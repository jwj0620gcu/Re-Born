#!/usr/bin/env python3
"""COI 근거 도구: 원문 보존, 문단 추출, 열람 기록, 근거 카드 생성, 채점.

LLM은 문단 ID만 고른다. 발췌 텍스트는 이 도구가 원본에서 잘라낸다.
"""
import argparse
import hashlib
import json
import re
import sys
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from html.parser import HTMLParser
from urllib import error, parse, request, robotparser

import pymupdf
import trafilatura

ROOT = Path(__file__).resolve().parent.parent
POLICY = json.loads((ROOT / "tools" / "source_policy.json").read_text(encoding="utf-8"))
UA = POLICY["user_agent"]
MAX_BYTES = 100 * 1024 * 1024
SHOW_LIMIT = 40
CHALLENGE = re.compile(r"just a moment|captcha|verify you are human|are you human|enable javascript and cookies", re.I)
EXTRACTOR = "v2"
ERROR_PAGE = re.compile(r"technical difficulties|page not found|404 not found|access denied|forbidden|checking your browser|are you a robot|request blocked|this page (?:is|was) (?:not available|removed)", re.I)
REQUIRED_META = ["publisher", "title", "published", "url", "accessed_at"]


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def die(message):
    print(f"오류: {message}", file=sys.stderr)
    sys.exit(1)


def case_dir(case):
    if not re.fullmatch(r"[A-Za-z0-9_-]+", case):
        die("사건 ID는 영문, 숫자, _, - 만 사용합니다")
    path = ROOT / "cases" / case
    path.mkdir(parents=True, exist_ok=True)
    return path


def log(case, event, **fields):
    with (case_dir(case) / "ledger.jsonl").open("a", encoding="utf-8") as f:
        f.write(json.dumps({"ts": now(), "event": event, **fields}, ensure_ascii=False) + "\n")


def ledger(case):
    path = case_dir(case) / "ledger.jsonl"
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line]


def domain_of(url):
    host = parse.urlsplit(url).hostname or ""
    return host[4:] if host.startswith("www.") else host


def canon(url):
    parts = parse.urlsplit(url.strip())
    query = f"?{parts.query}" if parts.query else ""
    return f"{(parts.hostname or '').removeprefix('www.')}{parts.path.rstrip('/')}{query}".lower()


def doc_id_for(url):
    slug = re.sub(r"[^a-z0-9]+", "-", domain_of(url).lower()).strip("-")
    return f"{slug}-{hashlib.sha256(canon(url).encode()).hexdigest()[:8]}"


def doc_dir(case, doc):
    path = case_dir(case) / "docs" / doc
    if not path.is_dir():
        die(f"문서를 찾을 수 없습니다: {doc}")
    return path


def discovery_only_reason(url):
    host = domain_of(url)
    for domain, reason in POLICY["discovery_only"].items():
        if host == domain or host.endswith("." + domain):
            return reason
    return None


def http_get(url):
    req = request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
    with request.urlopen(req, timeout=60) as r:
        return r.status, r.headers.get("Content-Type", ""), r.read(MAX_BYTES), r.geturl()


def robots_allows(url):
    """robots 금지와 robots 읽기 실패를 구분해 돌려준다."""
    parts = parse.urlsplit(url)
    robots_url = f"{parts.scheme}://{parts.netloc}/robots.txt"
    try:
        _, _, body, _ = http_get(robots_url)
    except error.HTTPError as e:
        if e.code == 404:
            return "allowed"
        return f"unreadable:HTTP {e.code}"
    except Exception as e:
        return f"unreadable:{type(e).__name__}"
    parser = robotparser.RobotFileParser()
    parser.parse(body.decode("utf-8", "replace").splitlines())
    return "allowed" if parser.can_fetch(UA, url) else "disallowed"


def wait_for_domain(case, url):
    domain = domain_of(url)
    times = [e["ts"] for e in ledger(case) if e["event"] == "fetch_attempt" and e.get("domain") == domain]
    if times:
        elapsed = time.time() - datetime.fromisoformat(times[-1]).timestamp()
        remaining = POLICY["min_interval_seconds"] - elapsed
        if remaining > 0:
            time.sleep(remaining)


def fail(case, url, stage, reason):
    log(case, "failure", url=url, stage=stage, reason=reason)
    print(json.dumps({"ok": False, "url": url, "stage": stage, "reason": reason}, ensure_ascii=False))
    sys.exit(2)


def save_original(case, url, raw, kind, mode, final_url=None):
    doc = doc_id_for(url)
    path = case_dir(case) / "docs" / doc
    path.mkdir(parents=True, exist_ok=True)
    (path / f"original.{kind}").write_bytes(raw)
    meta_path = path / "meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}
    meta.update(url=url, final_url=final_url or url, accessed_at=now(), kind=kind,
                sha256=hashlib.sha256(raw).hexdigest(), fetch_mode=mode)
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    log(case, "stored", url=url, doc_id=doc, fetch_mode=mode, sha256=meta["sha256"])
    return doc, meta


BLOCK_TAGS = {"p", "li", "h1", "h2", "h3", "h4", "h5", "h6", "td", "th", "blockquote", "dd", "dt", "pre", "br", "tr", "div", "section", "article"}
SKIP_TAGS = {"script", "style", "noscript", "nav", "header", "footer", "aside", "form", "svg", "button", "select", "template"}


class _BlockText(HTMLParser):
    """HTML을 블록 태그 경계로 나눈다(트라필라투라가 본문을 한 줄로 뭉칠 때의 결정적 대체 경로)."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.blocks, self.buf, self.skip = [], [], 0

    def flush(self):
        text = " ".join("".join(self.buf).split())
        if text:
            self.blocks.append(text)
        self.buf = []

    def handle_starttag(self, tag, attrs):
        if tag in SKIP_TAGS:
            self.skip += 1
        elif tag in BLOCK_TAGS:
            self.flush()

    def handle_endtag(self, tag):
        if tag in SKIP_TAGS:
            self.skip = max(0, self.skip - 1)
        elif tag in BLOCK_TAGS:
            self.flush()

    def handle_data(self, data):
        if not self.skip:
            self.buf.append(data)


def html_blocks(html):
    parser = _BlockText()
    parser.feed(html)
    parser.close()
    parser.flush()
    return parser.blocks


def build_paragraphs(raw, kind, extractor="v1"):
    """원본 바이트에서 문단을 만든다. 같은 입력이면 항상 같은 결과를 낸다.
    v2: HTML 추출이 덩어리지면(평균 문단 1500자 초과) 블록 태그 분할로 대체한다. 기존 문서는 meta의 extractor 값(없으면 v1)으로 재현한다."""
    items = []
    if kind == "pdf":
        with pymupdf.open(stream=raw, filetype="pdf") as pdf:
            pages = pdf.page_count
            for number, page in enumerate(pdf, start=1):
                height = page.rect.height
                for x0, y0, x1, y1, text, _, block_type in page.get_text("blocks"):
                    norm = " ".join(text.split())
                    if block_type != 0 or not norm:
                        continue
                    in_margin = y1 < height * 0.07 or y0 > height * 0.93
                    if in_margin and len(norm) < 120:
                        continue
                    items.append((number, norm))
    else:
        pages = None
        text = trafilatura.extract(raw.decode("utf-8", "replace"), include_tables=True, favor_recall=True) or ""
        items = [(None, " ".join(line.split())) for line in text.splitlines() if line.strip()]
        if extractor == "v2" and items and sum(len(t) for _, t in items) / len(items) > 1500:
            items = [(None, t) for t in html_blocks(raw.decode("utf-8", "replace"))]
    paragraphs, offset = [], 0
    for index, (page, text) in enumerate(items, start=1):
        paragraphs.append({"para_id": index, "page": page, "start": offset, "end": offset + len(text), "text": text,
                           "fragment": len(text) >= 40 and not re.search(r"[.!?:;)\]\"”’]$", text)})
        offset += len(text) + 1
    return paragraphs, pages


def paragraphs_of(case, doc):
    path = doc_dir(case, doc) / "paragraphs.jsonl"
    if not path.exists():
        die(f"먼저 extract를 실행하세요: {doc}")
    return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line]


def meta_of(case, doc):
    return json.loads((doc_dir(case, doc) / "meta.json").read_text(encoding="utf-8"))


def read_ids(case, doc):
    return {i for e in ledger(case) if e["event"] == "read" and e["doc_id"] == doc for i in e["para_ids"]}


def cmd_discover(a):
    log(a.case, "discovered", url=a.url, title=a.title, query=a.query, source=a.source)
    print(json.dumps({"ok": True, "url": a.url, "level": "검색 결과만"}, ensure_ascii=False))


def cmd_query(a):
    log(a.case, "query", issue=a.issue, query=a.text)
    print(json.dumps({"ok": True}))


def cmd_fetch(a):
    reason = discovery_only_reason(a.url)
    if reason:
        fail(a.case, a.url, "access", f"discovery_only: {reason}")
    robots = robots_allows(a.url)
    if POLICY.get("respect_robots", True) and robots != "allowed":
        fail(a.case, a.url, "access", f"robots {robots}")
    wait_for_domain(a.case, a.url)
    log(a.case, "fetch_attempt", url=a.url, domain=domain_of(a.url), robots=robots)
    try:
        _, content_type, raw, final_url = http_get(a.url)
    except error.HTTPError as e:
        fail(a.case, a.url, "access", f"HTTP {e.code}")
    except Exception as e:
        fail(a.case, a.url, "access", f"{type(e).__name__}: {e}")
    is_pdf = raw[:5] == b"%PDF-" or "pdf" in content_type.lower()
    if not is_pdf and len(raw) < 200_000 and CHALLENGE.search(raw[:20_000].decode("utf-8", "replace")):
        fail(a.case, a.url, "access", "사람 확인 또는 봇 차단 화면. 우회하지 않고 중단")
    doc, meta = save_original(a.case, a.url, raw, "pdf" if is_pdf else "html", "http", final_url)
    print(json.dumps({"ok": True, "doc_id": doc, "kind": meta["kind"], "sha256": meta["sha256"]}, ensure_ascii=False))


def cmd_ingest(a):
    raw = Path(a.file).read_bytes()
    kind = "pdf" if raw[:5] == b"%PDF-" else "html"
    log(a.case, "failure", url=a.url, stage="access", reason=f"자동 수집 불가, 수동 등록: {a.reason}")
    doc, meta = save_original(a.case, a.url, raw, kind, "manual_upload")
    print(json.dumps({"ok": True, "doc_id": doc, "fetch_mode": "manual_upload", "sha256": meta["sha256"]}, ensure_ascii=False))


def cmd_extract(a):
    path = doc_dir(a.case, a.doc)
    meta = meta_of(a.case, a.doc)
    raw = (path / f"original.{meta['kind']}").read_bytes()
    try:
        paragraphs, pages = build_paragraphs(raw, meta["kind"], EXTRACTOR)
    except Exception as e:
        fail(a.case, meta["url"], "pdf_read", f"{type(e).__name__}: {e}")
    if not paragraphs:
        fail(a.case, meta["url"], "pdf_read", "추출된 텍스트 없음. 스캔본이거나 본문 추출 실패")
    body = " ".join(p["text"] for p in paragraphs)
    if len(body) < 3000 and (ERROR_PAGE.search(body) or CHALLENGE.search(body)):
        fail(a.case, meta["url"], "access", "오류·차단 페이지로 보임(본문 3000자 미만, 오류 문구). 근거로 쓰지 말 것")
    meta["extractor"] = EXTRACTOR
    (path / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    with (path / "paragraphs.jsonl").open("w", encoding="utf-8") as f:
        for p in paragraphs:
            f.write(json.dumps(p, ensure_ascii=False) + "\n")
    fragments = sum(p["fragment"] for p in paragraphs)
    log(a.case, "extracted", doc_id=a.doc, paragraphs=len(paragraphs), pages=pages, fragments=fragments)
    print(json.dumps({"ok": True, "doc_id": a.doc, "paragraphs": len(paragraphs), "pages": pages,
                      "fragments": fragments}, ensure_ascii=False))


def cmd_meta(a):
    path = doc_dir(a.case, a.doc) / "meta.json"
    meta = json.loads(path.read_text(encoding="utf-8"))
    for pair in a.set:
        if "=" not in pair:
            die(f"key=value 형식이 아닙니다: {pair}")
        key, value = pair.split("=", 1)
        meta[key] = value
    path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(meta, ensure_ascii=False, indent=2))


def cmd_search(a):
    pattern = re.compile(a.pattern, re.I)
    hits = [p for p in paragraphs_of(a.case, a.doc) if pattern.search(p["text"])]
    print("검색 일치 목록입니다. 열람으로 기록되지 않으며 인용하려면 show로 읽어야 합니다.")
    for p in hits[:a.limit]:
        print(f"#{p['para_id']} p.{p['page']} {p['text'][:90]}")
    print(f"일치 {len(hits)}건, 표시 {min(len(hits), a.limit)}건")


def cmd_show(a):
    paragraphs = paragraphs_of(a.case, a.doc)
    if a.end - a.start + 1 > SHOW_LIMIT:
        die(f"한 번에 {SHOW_LIMIT}문단까지 읽을 수 있습니다")
    shown = [p for p in paragraphs if a.start <= p["para_id"] <= a.end]
    for p in shown:
        mark = " [파편 가능]" if p["fragment"] else ""
        print(f"#{p['para_id']} p.{p['page']}{mark}\n{p['text']}\n")
    log(a.case, "read", doc_id=a.doc, para_ids=[p["para_id"] for p in shown])
    print(f"-- 전체 {len(paragraphs)}문단 중 #{a.start}~#{a.end} 표시")


def doc_rows(case):
    events = ledger(case)
    rows, seen = [], set()
    base = case_dir(case) / "docs"
    for path in sorted(base.iterdir()) if base.exists() else []:
        meta = json.loads((path / "meta.json").read_text(encoding="utf-8"))
        seen.add(canon(meta["url"]))
        para_file = path / "paragraphs.jsonl"
        if para_file.exists():
            total = len(para_file.read_text(encoding="utf-8").splitlines())
            percent = round(len(read_ids(case, path.name)) * 100 / total)
            level = "원문 전체" if percent == 100 else f"원문 일부 {percent}%" if percent else "수집됨, 미열람"
        else:
            level = "수집됨, 미추출"
        rows.append({"doc": path.name, "url": meta["url"], "level": level, "mode": meta["fetch_mode"]})
    failures = {canon(e["url"]): e for e in events if e["event"] == "failure" and e["stage"] != "citation"}
    for e in events:
        is_source = e["event"] == "discovered" or (e["event"] == "failure" and e["stage"] != "citation")
        key = canon(e["url"]) if is_source else None
        if key and key not in seen:
            seen.add(key)
            failed = failures.get(key)
            level = f"미접근 ({failed['stage']}: {failed['reason']})" if failed else "검색 결과만"
            rows.append({"doc": "-", "url": e["url"], "level": level, "mode": "-"})
    return rows


def cmd_status(a):
    for row in doc_rows(a.case):
        print(f"{row['level']} | {row['mode']} | {row['doc']} | {row['url']}")


# ── 타당성 점수 ─────────────────────────────────────────────
# AI는 범주만 고른다(assessment). 점수는 이 표로 프로그램이 계산한다 — 모델이 숫자를 직접 쓰지 않는다.
# 합계 최대 100. 변호사 판정(동등/부분/무관)으로 가중치를 보정하기 전까지는 "근거 적합도 추정치"다.
ASSESS = {  # v3 가중치(2026-11-11): r2 4건 382카드 보정 — direct·위험유형 일치 강화, 전국 서술을 지역 일치와 동급으로
    "issue_fit": {"direct": 34, "partial": 14, "background": 4, "none": 0},
    "time": {"match": 15, "adjacent": 9, "unknown": 4, "mismatch": 2},
    "region": {"match": 8, "national": 8, "unknown": 3, "other": 2},
    "group": {"match": 8, "broader": 6, "other": 1},
    "activity_level": {"match": 5, "broader": 4, "unknown": 3, "higher_only": 1},
    "risk_type": {"match": 12, "related": 3, "other": 0},
    "source_tier": {"gov_io": 10, "ngo_major": 9, "tribunal_coi": 10, "research": 7,
                    "news_international": 6, "news_local": 5, "other": 2},
    "specificity": {"concrete": 3, "general": 1},
}
ASSESS_LABEL = {"issue_fit": "쟁점 적합", "time": "시기", "region": "지역", "group": "대상 집단",
                "activity_level": "활동 수준", "risk_type": "위험 유형", "source_tier": "출처",
                "specificity": "구체성", "reading": "열람 범위"}
STANCES = {"supports", "limits"}


def reading_points(case, doc):
    """열람 범위(도구 기록): 문서 20% 이상 읽었거나 30문단 이상 읽었으면 문맥 확인으로 본다."""
    paragraphs = paragraphs_of(case, doc)
    read = read_ids(case, doc)
    if not paragraphs:
        return 0
    return 5 if len(read) >= 30 or len(read) / len(paragraphs) >= 0.2 else 3


def validity(case, item):
    a = item.get("assessment")
    if not a:
        return None, {}
    parts = {k: ASSESS[k].get(a.get(k), 0) for k in ASSESS}
    parts["reading"] = reading_points(case, item["doc_id"])
    return sum(parts.values()), parts


def issue_support(case, selection):
    """쟁점별 뒷받침 정도: 서로 다른 발행처의 상위 3개 카드(지지 방향)로 0.6/0.25/0.15 가중합.
    같은 기관 문서를 여러 장 모아도 올라가지 않고, 독립 출처가 겹칠 때 올라간다."""
    out = {}
    for issue in selection.get("issues", []):
        best = {}
        counter = 0
        for item in selection.get("evidence", []):
            if item.get("issue_id") != issue["id"]:
                continue
            pct, _ = validity(case, item)
            if pct is None:
                continue
            if item["assessment"].get("stance") == "limits":
                counter += 1
                continue
            pub = (meta_of(case, item["doc_id"]).get("publisher") or item["doc_id"]).strip().lower()
            best[pub] = max(best.get(pub, 0), pct)
        top = sorted(best.values(), reverse=True)[:3] + [0, 0, 0]
        out[issue["id"]] = {"support_pct": round(0.6 * top[0] + 0.25 * top[1] + 0.15 * top[2]),
                            "publishers": len(best), "counter_cards": counter}
    return out


def gate(case, selection):
    errors = []
    issue_ids = {i["id"] for i in selection.get("issues", [])}
    for n, item in enumerate(selection.get("evidence", []), start=1):
        label, doc = f"근거 {n}", item.get("doc_id", "")
        if "excerpt" in item or "quote" in item:
            errors.append(f"{label}: 발췌문을 직접 넣을 수 없습니다. para_ids만 사용하세요")
        if item.get("issue_id") not in issue_ids:
            errors.append(f"{label}: 알 수 없는 쟁점 {item.get('issue_id')}")
        path = case_dir(case) / "docs" / doc
        if not doc or not (path / "paragraphs.jsonl").exists():
            errors.append(f"{label}: 추출된 문서가 없습니다 ({doc})")
            continue
        meta = meta_of(case, doc)
        raw = (path / f"original.{meta['kind']}").read_bytes()
        if hashlib.sha256(raw).hexdigest() != meta["sha256"]:
            errors.append(f"{label}: 원본 해시 불일치")
        fresh = {p["para_id"]: p for p in build_paragraphs(raw, meta["kind"], meta.get("extractor", "v1"))[0]}
        stored = {p["para_id"]: p for p in paragraphs_of(case, doc)}
        read = read_ids(case, doc)
        para_ids = item.get("para_ids", [])
        for pid in para_ids:
            if pid not in stored or pid not in fresh or stored[pid]["text"] != fresh[pid]["text"]:
                errors.append(f"{label}: 문단 #{pid}이 원본과 일치하지 않습니다")
            if pid not in read:
                errors.append(f"{label}: 문단 #{pid}은 열람 기록이 없습니다")
        if not para_ids or len(para_ids) != len(item.get("translation", [])):
            errors.append(f"{label}: 원문 문단 수와 번역 문단 수가 다릅니다")
        for field in ("relevance", "limits"):
            if not str(item.get(field, "")).strip():
                errors.append(f"{label}: {field} 항목이 비어 있습니다")
        a = item.get("assessment")
        if a is not None:
            for key, table in ASSESS.items():
                if a.get(key) not in table:
                    errors.append(f"{label}: assessment.{key} 값은 {sorted(table)} 중 하나여야 합니다 (현재 {a.get(key)!r})")
            if a.get("stance") not in STANCES:
                errors.append(f"{label}: assessment.stance 값은 {sorted(STANCES)} 중 하나여야 합니다")
            if "pct" in a or "score" in a:
                errors.append(f"{label}: 점수는 도구가 계산합니다. assessment에 숫자를 넣지 마세요")
    return errors


def cmd_render(a):
    selection = json.loads(Path(a.selection).read_text(encoding="utf-8"))
    errors = gate(a.case, selection)
    if errors:
        log(a.case, "failure", url="-", stage="citation", reason="; ".join(errors))
        die("검증 게이트 실패, 출력을 만들지 않았습니다\n- " + "\n- ".join(errors))
    lines = ["# COI 근거 초안", "", "> 변호사 검토용 초안입니다. 번역은 기계 초벌이며 법률 판단을 포함하지 않습니다.",
             "> 타당성 %는 에이전트가 고른 조건 일치 범주를 도구가 고정 가중치로 합산한 추정치입니다. 난민 인정 가능성이 아니며, 변호사 판정으로 보정 전입니다.", ""]
    support = issue_support(a.case, selection)
    if any(item.get("assessment") for item in selection["evidence"]):
        lines += ["## 쟁점별 뒷받침 요약", "", "| 쟁점 | 근거 카드 | 독립 발행처 | 뒷받침 % | 불리·한정 카드 |", "|---|--:|--:|--:|--:|"]
        for issue in selection["issues"]:
            n = sum(e["issue_id"] == issue["id"] for e in selection["evidence"])
            s_ = support[issue["id"]]
            lines.append(f"| {issue['id']}. {issue['text'][:60]} | {n} | {s_['publishers']} | {s_['support_pct']}% | {s_['counter_cards']} |")
        lines.append("")
    for issue in selection["issues"]:
        lines += [f"## {issue['id']}. {issue['text']}", ""]
        for item in [e for e in selection["evidence"] if e["issue_id"] == issue["id"]]:
            meta = meta_of(a.case, item["doc_id"])
            paragraphs = {p["para_id"]: p for p in paragraphs_of(a.case, item["doc_id"])}
            chosen = [paragraphs[i] for i in item["para_ids"]]
            missing = [k for k in REQUIRED_META if not meta.get(k)]
            pages = sorted({p["page"] for p in chosen if p["page"]})
            where = f"{pages[0]}-{pages[-1]}쪽" if len(pages) > 1 else f"{pages[0]}쪽" if pages else "HTML 문서, 쪽수 없음"
            where += " / 문단 " + ", ".join(f"#{i}" for i in item["para_ids"])
            lines += [f"### {meta.get('publisher', '[발행기관 미확인]')} — {meta.get('title', '[제목 미확인]')}", "",
                      f"- 발행일: {meta.get('published', '미확인')}", f"- 다루는 시기: {meta.get('coverage', '미확인')}",
                      f"- 원문 URL: {meta['url']}", f"- 접속일시: {meta['accessed_at']}", f"- 위치: {where}",
                      f"- 확인 수준: {next(r['level'] for r in doc_rows(a.case) if r['doc'] == item['doc_id'])}",
                      f"- SHA-256: `{meta['sha256']}`"]
            if meta["fetch_mode"] == "manual_upload":
                lines.append("- 수집 경로: 자동 수집 실패 후 수동 등록")
            if missing:
                lines.append(f"- ⚠ 누락 메타데이터: {', '.join(missing)}")
            if any(p["fragment"] for p in chosen):
                lines.append("- ⚠ 문단이 잘렸을 수 있습니다. 원문과 앞뒤 문맥을 확인하세요")
            lines += ["", "**원문 발췌 (도구가 원본에서 추출)**", ""] + [f"> {p['text']}\n>" for p in chosen]
            lines += ["", "**국문 번역 (기계 초벌)**", ""] + [f"> {t}\n>" for t in item["translation"]]
            lines += ["", f"**쟁점과의 관련성:** {item['relevance']}", "", f"**불일치 조건·추가 확인 필요:** {item['limits']}", ""]
            pct, parts = validity(a.case, item)
            if pct is not None:
                stance = "불리·한정 근거" if item["assessment"].get("stance") == "limits" else "지지 근거"
                detail = ", ".join(f"{ASSESS_LABEL[k]} {item['assessment'].get(k, '-') if k != 'reading' else ''}{v}" for k, v in parts.items())
                lines += [f"**타당성 {pct}%** ({stance}) — {detail}", ""]
    lines += ["## 자료 접근 현황", "", "| 확인 수준 | 수집 | URL |", "|---|---|---|"]
    lines += [f"| {r['level']} | {r['mode']} | {r['url']} |" for r in doc_rows(a.case)]
    out = case_dir(a.case) / "evidence.md"
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    log(a.case, "rendered", evidence=len(selection["evidence"]))
    print(json.dumps({"ok": True, "output": str(out), "evidence": len(selection["evidence"])}, ensure_ascii=False))


def cmd_assess(a):
    selection = json.loads(Path(a.selection).read_text(encoding="utf-8"))
    cards = []
    for n, item in enumerate(selection.get("evidence", []), start=1):
        pct, parts = validity(a.case, item)
        cards.append({"n": n, "issue_id": item["issue_id"], "doc_id": item["doc_id"], "para_ids": item["para_ids"],
                      "pct": pct, "stance": (item.get("assessment") or {}).get("stance"), "parts": parts})
    print(json.dumps({"cards": cards, "issues": issue_support(a.case, selection)}, ensure_ascii=False, indent=2))


def shingles(text, size=5):
    text = unicodedata.normalize("NFKC", text.replace("­", "").replace("-\n", ""))
    tokens = re.findall(r"[^\W_]+", text.lower())
    if len(tokens) <= size:
        return {tuple(tokens)} if tokens else set()
    return {tuple(tokens[i:i + size]) for i in range(len(tokens) - size + 1)}


COVERAGE_THRESHOLD = 0.6


def locate(gold_text, paragraphs):
    """문서 안에서 정답 문단을 찾는다. 짧은 파편 하나로 일치 처리되지 않도록 정답 대비 합산 포함률을 본다."""
    gold_set = shingles(gold_text)
    if not gold_set:
        return [], 0.0
    hits, covered = [], set()
    for p in paragraphs:
        overlap = gold_set & shingles(p["text"])
        if overlap and (len(overlap) >= 3 or len(gold_set) <= 3):
            hits.append(p["para_id"])
            covered |= overlap
    coverage = len(covered) / len(gold_set)
    return (hits, coverage) if coverage >= COVERAGE_THRESHOLD else ([], coverage)


def year_of(value):
    found = re.search(r"(19|20)\d{2}", str(value or ""))
    return found.group(0) if found else None


def word_set(value):
    return {w for w in re.findall(r"[a-z0-9]+", str(value or "").lower()) if len(w) > 2}


def match_type(item, meta):
    """같은 문서인지, 같은 기관의 다른 연도판인지, 다른 문서의 재인용인지 구분한다."""
    item_words, meta_words = word_set(item.get("publisher")), word_set(meta.get("publisher"))
    same_publisher = bool(item_words & meta_words)
    if not same_publisher and not (word_set(item.get("title")) & word_set(meta.get("title"))):
        return "other_document"
    if not same_publisher:
        return "other_document"
    item_year, meta_year = year_of(item.get("published")), year_of(meta.get("published"))
    if item_year and meta_year and item_year != meta_year:
        return "other_edition"
    return "same_document"


def title_seen(item, events):
    """URL이 달라도 제목이 충분히 겹치면 같은 문서를 발견한 것으로 본다."""
    gold_words = word_set(item.get("title"))
    if len(gold_words) < 3:
        return None
    best, best_score = None, 0.0
    for e in events:
        if e["event"] != "discovered":
            continue
        words = word_set(e.get("title"))
        if not words:
            continue
        score = len(gold_words & words) / len(gold_words | words)
        if score > best_score:
            best, best_score = e, score
    return best if best_score >= 0.6 else None


RANK = {"same_document": 0, "other_edition": 1, "other_document": 2}


def cmd_score(a):
    gold = json.loads(Path(a.gold).read_text(encoding="utf-8"))
    selection = json.loads(Path(a.selection).read_text(encoding="utf-8")) if a.selection else {"evidence": []}
    selected = {(e["doc_id"], i) for e in selection["evidence"] for i in e["para_ids"]}
    events = ledger(a.case)
    base = case_dir(a.case) / "docs"
    docs = {p.name: paragraphs_of(a.case, p.name) for p in base.iterdir() if (p / "paragraphs.jsonl").exists()} if base.exists() else {}
    metas = {doc: meta_of(a.case, doc) for doc in docs}
    reads = {doc: read_ids(a.case, doc) for doc in docs}
    seen = {canon(e["url"]) for e in events if e["event"] == "discovered"}
    failed = {canon(e["url"]) for e in events if e["event"] == "failure"}
    results = []
    for item in gold:
        candidates = []
        for doc, paragraphs in docs.items():
            hits, coverage = locate(item["excerpt"], paragraphs)
            if hits:
                candidates.append((RANK[match_type(item, metas[doc])], -coverage, doc, hits))
        candidates.sort()
        match, matched = None, []
        if candidates:
            rank, _, doc, hits = candidates[0]
            match = next(k for k, v in RANK.items() if v == rank)
            matched = [(doc, i) for i in hits]
        url = canon(item["url"]) if item.get("url") else None
        by_title = title_seen(item, events)
        if any(h in selected for h in matched):
            stage = "selected"
        elif any(i in reads[d] for d, i in matched):
            stage = "read_not_selected"
        elif matched:
            stage = "indexed_not_read"
        elif (url and url in failed) or (by_title and canon(by_title["url"]) in failed):
            stage = "discovered_access_failed"
        elif (url and url in seen) or by_title:
            stage = "discovered_not_collected"
        elif url:
            stage = "not_discovered"
        else:
            stage = "not_found_url_unknown"
        results.append({"id": item["id"], "stage": stage, "match": match, "matched": matched[:5]})
    counts = {}
    for r in results:
        counts[r["stage"]] = counts.get(r["stage"], 0) + 1
    recalled = counts.get("selected", 0)
    print(json.dumps({"gold": len(gold), "selected": recalled, "recall": round(recalled / len(gold), 3) if gold else None,
                      "stages": counts, "items": results}, ensure_ascii=False, indent=2))


def build_parser():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    def add(name, handler, *args):
        p = sub.add_parser(name)
        p.add_argument("--case", required=True)
        for flags, options in args:
            p.add_argument(flags, **options)
        p.set_defaults(handler=handler)

    req = {"required": True}
    add("query", cmd_query, ("--issue", req), ("--text", req))
    add("discover", cmd_discover, ("--url", req), ("--title", {"default": ""}), ("--query", {"default": ""}), ("--source", {"default": ""}))
    add("fetch", cmd_fetch, ("--url", req))
    add("ingest", cmd_ingest, ("--url", req), ("--file", req), ("--reason", req))
    add("extract", cmd_extract, ("--doc", req))
    add("meta", cmd_meta, ("--doc", req), ("--set", {"nargs": "+", "required": True}))
    add("search", cmd_search, ("--doc", req), ("--pattern", req), ("--limit", {"type": int, "default": 40}))
    add("show", cmd_show, ("--doc", req), ("--start", {"type": int, "required": True}), ("--end", {"type": int, "required": True}))
    add("status", cmd_status)
    add("render", cmd_render, ("--selection", req))
    add("assess", cmd_assess, ("--selection", req))
    add("score", cmd_score, ("--gold", req), ("--selection", {"default": None}))
    return parser


if __name__ == "__main__":
    arguments = build_parser().parse_args()
    arguments.handler(arguments)
