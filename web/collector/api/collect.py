"""Fixed-origin public COI document collector for the research server."""
from hashlib import sha256
from hmac import compare_digest
from http.server import BaseHTTPRequestHandler
import json
import os
from pathlib import Path
import time
from urllib.parse import urljoin, urlsplit

from protego import Protego
from scrapling.fetchers import Fetcher

POLICY = json.loads((Path(__file__).resolve().parent.parent / "policy.json").read_text())
AUTOMATIC = set(POLICY["automatic"])
PERMITTED = AUTOMATIC | set(POLICY["robotsRequired"])
AGENT = "ReBorn-COI/1.0"
MAX_BYTES = 30 * 1024 * 1024
RESPONSE_CHUNK_BYTES = 256 * 1024


def allowed_origin(url):
    u = urlsplit(url)
    return u.scheme == "https" and u.netloc in PERMITTED and not u.fragment


def get(url):
    return Fetcher.get(
        url, headers={"User-Agent": AGENT}, impersonate=None,
        stealthy_headers=False, follow_redirects=False, retries=1, timeout=8,
    )


def collect(url):
    robots_cache = {}
    for _ in range(3):
        if not allowed_origin(url):
            return "source_policy"
        u = urlsplit(url)
        if u.netloc in {"hrw.org", "www.hrw.org"} and u.path.lower().endswith(".pdf"):
            return "source_policy"
        if u.netloc not in robots_cache:
            robots = get(f"https://{u.netloc}/robots.txt")
            if robots.status == 200 and "text/plain" in robots.headers.get("content-type", "") and not robots.headers.get("cf-mitigated"):
                robot = Protego.parse(robots.body.decode("utf-8", "replace"))
            elif robots.status not in {404, 410} or u.netloc not in AUTOMATIC:
                return "robots_http_" + str(robots.status)
            else:
                robot = Protego.parse("")
            robots_cache[u.netloc] = robot
        robot = robots_cache[u.netloc]
        if not robot.can_fetch(url, AGENT):
            return "robots_denied"
        delay = max(2, robot.crawl_delay(AGENT) or 0)
        if delay > 5:
            return "robots_delay"
        time.sleep(delay)
        response = get(url)
        if response.headers.get("cf-mitigated"):
            return "challenge"
        if response.status in {301, 302, 303, 307, 308}:
            location = response.headers.get("location")
            next_url = urljoin(url, location) if location else ""
            if not next_url or urlsplit(next_url).netloc != u.netloc:
                return "redirect_origin"
            url = next_url
            continue
        if response.status != 200:
            return "http_" + str(response.status)
        body = response.body
        if len(body) > MAX_BYTES:
            return "too_large"
        content_type = response.headers.get("content-type", "")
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
