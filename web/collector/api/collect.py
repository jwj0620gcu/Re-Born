"""Public COI document collector for the research server."""
from hashlib import sha256
from hmac import compare_digest
from http.client import HTTPSConnection
from http.server import BaseHTTPRequestHandler
from ipaddress import ip_address, ip_network
import json
import os
from pathlib import Path
import re
import socket
import ssl
import time
from urllib.parse import quote, urljoin, urlsplit

from protego import Protego
from scrapling.fetchers import Fetcher

CONFIG = Path(__file__).resolve().parent.parent
POLICY = json.loads((CONFIG / "policy.json").read_text())
VERIFIED_URLS = {
    source["url"] for source in json.loads((CONFIG / "verified-sources.json").read_text())
}
AUTOMATIC = set(POLICY["automatic"])
REGISTERED = AUTOMATIC | set(POLICY["robotsRequired"])
DISCOVERY_ONLY = set(POLICY["discoveryOnly"])
SOURCE_APPROVALS = POLICY["sourceApprovals"]
DNS_NAME = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?")
NATIVE_V6 = ip_network("2000::/3")
SIX_TO_FOUR = ip_network("2002::/16")
TEREDO = ip_network("2001::/32")
TLS = ssl.create_default_context()
AGENT = "ReBorn-COI/1.0"
MAX_BYTES = 30 * 1024 * 1024
RESPONSE_CHUNK_BYTES = 256 * 1024
MAX_ROBOTS_BYTES = 500 * 1024
COLLECT_BUDGET_SECONDS = 45
REQUEST_TIMEOUT_SECONDS = 8
REDIRECTS = {301, 302, 303, 307, 308}


def has_source_approval(url):
    if re.search(r"%(?:25|2e|2f|5c)|(?:^|/)\.{1,2}(?:/|$)", url.path, flags=re.IGNORECASE):
        return False
    return any(url.hostname == grant["hostname"] and (
        url.path in grant["exactPaths"] or any(
            prefix.endswith("/") and url.path.startswith(prefix) for prefix in grant["pathPrefixes"]
        )
    ) for grant in SOURCE_APPROVALS)


def allowed_origin(url, robots_for=None):
    if re.search(r"[\x00-\x20\x7f\\]", url) or "#" in url:
        return False
    u = urlsplit(url)
    host = u.hostname or ""
    if u.scheme != "https" or u.netloc not in {host, f"{host}:443"}:
        return False
    if len(host) > 253 or not DNS_NAME.fullmatch(host):
        return False
    if any(host == domain or host.endswith("." + domain) for domain in DISCOVERY_ONLY):
        # robots.txt 조회는 승인된 문서를 수집할 때만 내부적으로 허용한다.
        scope = robots_for if u.path == "/robots.txt" and robots_for and robots_for.hostname == host else u
        if not has_source_approval(scope):
            return False
    return host in REGISTERED or not u.query


def public_endpoint(address):
    ip = ip_address(address)
    if not ip.is_global or ip.is_multicast or ip.is_reserved:
        return False
    return ip.version == 4 or (ip in NATIVE_V6 and ip not in SIX_TO_FOUR and ip not in TEREDO)


def resolve_public(host):
    results = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    endpoints = [(family, address) for family, _, _, _, address in results]
    if not endpoints or any(not public_endpoint(address[0]) for _, address in endpoints):
        return None
    return next((item for item in endpoints if item[0] == socket.AF_INET), endpoints[0])


class PinnedHTTPSConnection(HTTPSConnection):
    def __init__(self, host, endpoint):
        super().__init__(host, port=443, timeout=REQUEST_TIMEOUT_SECONDS, context=TLS)
        self.endpoint = endpoint

    def connect(self):
        family, address = self.endpoint
        with socket.socket(family, socket.SOCK_STREAM) as sock:
            sock.settimeout(self.timeout)
            sock.connect(address)
            self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def get_public(url, endpoint, max_bytes):
    u = urlsplit(url)
    path = quote(u.path or "/", safe="/%:@!$&'()*+,;=-._~")
    connection = PinnedHTTPSConnection(u.hostname, endpoint)
    try:
        connection.request("GET", path, headers={
            "User-Agent": AGENT,
            "Accept-Encoding": "identity",
            "Accept": "application/pdf,text/html,text/plain;q=0.9",
        })
        with connection.getresponse() as response:
            headers = {key.lower(): value for key, value in response.getheaders()}
            if response.status != 200 or headers.get("cf-mitigated"):
                return response.status, headers, b""
            if headers.get("content-encoding", "").lower() not in {"", "identity"}:
                return "unsupported_encoding"
            body = response.read(max_bytes + 1)
            return "too_large" if len(body) > max_bytes else (response.status, headers, body)
    finally:
        connection.close()


def get(url):
    return Fetcher.get(
        url, headers={"User-Agent": AGENT}, impersonate=None,
        stealthy_headers=False, follow_redirects=False, retries=1, timeout=REQUEST_TIMEOUT_SECONDS,
    )


def collect(url):
    robots_cache = {}
    endpoints = {}
    deadline = time.monotonic() + COLLECT_BUDGET_SECONDS

    def request(url, max_bytes):
        host = urlsplit(url).hostname
        if host in REGISTERED:
            response = get(url)
            return response.status, response.headers, response.body
        if host not in endpoints:
            try:
                endpoints[host] = resolve_public(host)
            except OSError:
                return "dns_failed"
        endpoint = endpoints[host]
        return get_public(url, endpoint, max_bytes) if endpoint else "non_public_address"
    for _ in range(3):
        if not allowed_origin(url):
            return "source_policy"
        u = urlsplit(url)
        if u.hostname in {"hrw.org", "www.hrw.org"} and u.path.lower().endswith(".pdf"):
            return "source_policy"
        if u.hostname not in robots_cache:
            robots_url = f"https://{u.hostname}/robots.txt"
            if not allowed_origin(robots_url, robots_for=u):
                return "source_policy"
            result = request(robots_url, MAX_ROBOTS_BYTES)
            if isinstance(result, str):
                return "robots_" + result
            status, headers, body = result
            if headers.get("cf-mitigated"):
                return "robots_challenge"
            if status == 200 and "text/plain" in headers.get("content-type", "") and len(body) <= MAX_ROBOTS_BYTES:
                robot = Protego.parse(body.decode("utf-8", "replace"))
            elif status in {404, 410} and (url in VERIFIED_URLS or u.hostname in AUTOMATIC or
                    (u.hostname not in REGISTERED and not has_source_approval(u))):
                robot = Protego.parse("")
            else:
                return "robots_invalid" if status == 200 else "robots_http_" + str(status)
            robots_cache[u.hostname] = robot
        robot = robots_cache[u.hostname]
        if not robot.can_fetch(url, AGENT):
            return "robots_denied"
        delay = max(2, robot.crawl_delay(AGENT) or 0)
        if (u.hostname in REGISTERED and delay > 5) or time.monotonic() + delay + REQUEST_TIMEOUT_SECONDS > deadline:
            return "robots_delay"
        time.sleep(delay)
        result = request(url, MAX_BYTES)
        if isinstance(result, str):
            return result
        status, headers, body = result
        if headers.get("cf-mitigated"):
            return "challenge"
        if status in REDIRECTS:
            location = headers.get("location")
            next_url = urljoin(url, location) if location else ""
            if not next_url or not allowed_origin(next_url) or urlsplit(next_url).hostname != u.hostname:
                return "redirect_origin"
            url = next_url
            continue
        if status != 200:
            return "http_" + str(status)
        if len(body) > MAX_BYTES:
            return "too_large"
        content_type = headers.get("content-type", "")
        if body.startswith(b"%PDF-"):
            return url, "application/pdf", body
        if content_type.startswith(("text/html", "application/xhtml+xml")):
            return url, content_type, body
        return "unsupported_type"
    return "redirect_limit"


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        expected = os.environ.get("COI_SCRAPLING_TOKEN")
        supplied = self.headers.get("Authorization", "")
        if not expected or not compare_digest(supplied.encode(), f"Bearer {expected}".encode()):
            return self.send_error(404)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 4096:
                return self.send_error(400)
            payload = json.loads(self.rfile.read(length))
            url = payload.get("url") if isinstance(payload, dict) else None
            if not isinstance(url, str) or not allowed_origin(url):
                return self.send_error(400)
        except (ValueError, UnicodeError):
            return self.send_error(400)
        try:
            result = collect(url)
        except Exception:
            result = "connection_failed"
        if isinstance(result, str):
            body = json.dumps({"reason": result}).encode()
            self.send_response(422)
            self.send_header("Content-Type", "application/json")
        else:
            final_url, content_type, body = result
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("X-Coi-Final-Url", final_url)
            self.send_header("X-Coi-Sha256", sha256(body).hexdigest())
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        for offset in range(0, len(body), RESPONSE_CHUNK_BYTES):
            self.wfile.write(body[offset : offset + RESPONSE_CHUNK_BYTES])
            self.wfile.flush()
