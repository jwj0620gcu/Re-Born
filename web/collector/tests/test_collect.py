from types import SimpleNamespace
import socket
import unittest
from unittest.mock import patch

from api import collect


class PublicCollectionTests(unittest.TestCase):
    url = "https://reports.example.org/election/report.pdf"
    endpoint = (socket.AF_INET, ("93.184.216.34", 443))
    pdf = b"%PDF-1.4 testing"

    def test_public_url_has_no_credentials_or_query(self):
        self.assertTrue(collect.allowed_origin(self.url))
        for url in ("http://reports.example.org/report", self.url + "?tracking=1",
                    "https://username@reports.example.org/report", "https://reports.example.org:8443/report",
                    "https://localhost/report", "https://other.ecoi.net/report"):
            with self.subTest(url=url):
                self.assertFalse(collect.allowed_origin(url))

    def test_dns_rejects_nonpublic_and_mixed_results(self):
        public = (socket.AF_INET, socket.SOCK_STREAM, 0, "", self.endpoint[1])
        local = (socket.AF_INET, socket.SOCK_STREAM, 0, "", ("192.168.1.1", 443))
        with patch.object(collect.socket, "getaddrinfo", return_value=[public, local]):
            self.assertIsNone(collect.resolve_public("reports.example.org"))
        with patch.object(collect.socket, "getaddrinfo", return_value=[public]):
            self.assertEqual(collect.resolve_public("reports.example.org"), self.endpoint)

    def test_robots_and_pdf_use_the_same_validated_endpoint(self):
        responses = [
            (200, {"content-type": "text/plain"}, b"User-agent: *\nAllow: /election/"),
            (200, {"content-type": "application/pdf"}, self.pdf),
        ]
        with patch.object(collect, "resolve_public", return_value=self.endpoint) as resolve, \
                patch.object(collect, "get_public", side_effect=responses) as request, \
                patch.object(collect.time, "sleep"):
            self.assertEqual(collect.collect(self.url), (self.url, "application/pdf", self.pdf))
        resolve.assert_called_once_with("reports.example.org")
        self.assertEqual([call.args[1] for call in request.call_args_list], [self.endpoint, self.endpoint])

    def test_robots_disallow_or_unavailable_rules_stop_before_document(self):
        responses = [
            ((200, {"content-type": "text/plain"}, b"User-agent: *\nDisallow: /election/"), "robots_denied"),
            ((403, {}, b""), "robots_http_403"),
            ((200, {"content-type": "text/html"}, b"<html></html>"), "robots_invalid"),
        ]
        for robots, expected in responses:
            with self.subTest(expected=expected), \
                    patch.object(collect, "resolve_public", return_value=self.endpoint), \
                    patch.object(collect, "get_public", return_value=robots) as request:
                self.assertEqual(collect.collect(self.url), expected)
                request.assert_called_once()

    def test_registered_danish_pdf_uses_observed_robots_not_found(self):
        url = next(url for url in collect.VERIFIED_URLS if "nyidanmark.dk" in url)
        responses = [
            SimpleNamespace(status=404, headers={}, body=b""),
            SimpleNamespace(status=200, headers={}, body=self.pdf),
        ]
        with patch.object(collect, "get", side_effect=responses), patch.object(collect.time, "sleep"):
            self.assertEqual(collect.collect(url), (url, "application/pdf", self.pdf))
        with patch.object(collect, "get", return_value=responses[0]) as request:
            self.assertEqual(collect.collect("https://www.nyidanmark.dk/unregistered.pdf"), "robots_http_404")
            request.assert_called_once()

    def test_external_redirect_is_not_followed(self):
        responses = [(404, {}, b""), (302, {"location": "https://different.example.org/report.pdf"}, b"")]
        with patch.object(collect, "resolve_public", return_value=self.endpoint), \
                patch.object(collect, "get_public", side_effect=responses) as request, \
                patch.object(collect.time, "sleep"):
            self.assertEqual(collect.collect(self.url), "redirect_origin")
        self.assertEqual(request.call_count, 2)

    def test_amnesty_public_approval_applies_to_exact_host_and_still_respects_robots(self):
        document = "https://www.amnesty.org/en/documents/pol10/0320/2026/en/"
        self.assertTrue(collect.allowed_origin(document))
        self.assertFalse(collect.allowed_origin("https://other.amnesty.org/en/documents/public.pdf"))
        responses = [(200, {"content-type": "text/plain"}, b"User-agent: *\nDisallow: /en/documents/")]
        with patch.object(collect, "resolve_public", return_value=self.endpoint), \
                patch.object(collect, "get_public", side_effect=responses) as request:
            self.assertEqual(collect.collect(document), "robots_denied")
        request.assert_called_once_with("https://www.amnesty.org/robots.txt", self.endpoint, collect.MAX_ROBOTS_BYTES)

    def test_amnesty_cannot_collect_without_confirmed_robot_rules(self):
        document = "https://www.amnesty.org/en/documents/public.pdf"
        with patch.object(collect, "resolve_public", return_value=self.endpoint), \
                patch.object(collect, "get_public", return_value=(404, {}, b"")) as request:
            self.assertEqual(collect.collect(document), "robots_http_404")
        request.assert_called_once()


    def test_approved_repositories_still_check_robots_before_document(self):
        for host in ("www.ecoi.net", "www.refworld.org", "reliefweb.int"):
            document = f"https://{host}/report.pdf"
            self.assertTrue(collect.allowed_origin(document))
            with self.subTest(host=host), \
                    patch.object(collect, "resolve_public", return_value=self.endpoint), \
                    patch.object(collect, "get_public", return_value=(403, {}, b"")) as request:
                self.assertEqual(collect.collect(document), "robots_http_403")
            request.assert_called_once_with(f"https://{host}/robots.txt", self.endpoint, collect.MAX_ROBOTS_BYTES)
