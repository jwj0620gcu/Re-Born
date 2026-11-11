#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""코퍼스無 gold 분해: 문단 매칭 실패가 어느 단계에서 났는지 가른다.

retrieval_eval.py 는 "문단이 코퍼스 문단과 shingle 매칭됐나"만 본다.
매칭 안 된 gold(코퍼스無)를 발행처/연도 메타로 되짚어 3분류한다.

  A 추출·매칭 실패 : 같은 발행처 + 같은 연도 문서를 수집했는데 문단이 안 잡힘
                     → 발견·수집은 성공. 문단 추출/OCR/분절 또는 매칭 임계값 문제.
  B 판본 불일치   : 같은 발행처는 수집했으나 gold 연도와 다름
                     → 발견은 부분 성공, '올바른 판본' 미수집.
  C 미발견·미수집 : 그 발행처 문서가 코퍼스에 아예 없음
                     → 진짜 발견/수집 실패.

판정 규칙을 먼저 확정하지 말라는 원칙에 따라, 분류는 '측정의 보조'일 뿐
경계 사례(연도 미상 등)는 보수적으로 라벨하고 예시를 남긴다.

실행: .venv/bin/python -I tools/collection_gap.py [case ...]
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EVAL = ROOT / "eval"
CASES_DIR = ROOT / "cases"
REPORTS = ROOT / "reports" / "retrieval_eval"
OUT = REPORTS / "collection_gap"

DEFAULT_CASES = ["samuel", "mukhtar", "nahid", "navid", "sabrina", "samuel_v2"]

# 발행처 정규화: gold/doc 양쪽의 장황한 표기를 공통 시그니처 키워드로 축약.
PUB_ALIASES = [
    ("freedom house", {"freedom", "house"}),
    ("us state dept", {"department", "state"}),          # US Dept of State / Bureau of Democracy...
    ("irb canada", {"immigration", "refugee", "board"}),  # IRB Canada / Research Directorate
    ("unhcr", {"unhcr"}),
    ("uk home office", {"home", "office"}),
    ("uk home office", {"immigration", "nationality", "directorate"}),
    ("amnesty", {"amnesty"}),
    ("irin", {"irin"}),
    ("hrw", {"human", "rights", "watch"}),
    ("cori", {"cori"}),
    ("michigan", {"michigan"}),
    ("rdc ireland", {"refugee", "documentation", "centre"}),
    ("modern ghana", {"modern", "ghana"}),
    ("daily guide", {"daily", "guide"}),
    ("myjoyonline", {"myjoyonline"}),
    ("graphic", {"graphic"}),
    ("gna", {"ghana", "news", "agency"}),
    ("undp", {"undp"}),
    ("achpr", {"achpr"}),
    ("eisa", {"eisa"}),
]


def norm_tokens(s: str) -> set[str]:
    return set(re.findall(r"[a-z]+", (s or "").lower()))


def pub_sig(publisher: str, title: str = "") -> str:
    """발행처(+제목 보조)를 시그니처 키워드로. 못 맞추면 상위 토큰 2개."""
    toks = norm_tokens(publisher) | norm_tokens(title)
    for name, needed in PUB_ALIASES:
        if needed <= toks:
            return name
    # 폴백: 발행처의 불용어 제외 상위 토큰
    stop = {"the", "of", "and", "for", "in", "on", "a", "an", "to", "department",
            "bureau", "centre", "center", "office", "international", "national"}
    sig = [t for t in sorted(norm_tokens(publisher)) if t not in stop and len(t) > 2]
    return " ".join(sig[:2]) if sig else "(미상)"


def year_of(s) -> str | None:
    m = re.search(r"(19|20)\d{2}", str(s or ""))
    return m.group(0) if m else None


def load_doc_metas(case: str) -> list[dict]:
    metas = []
    docs = CASES_DIR / case / "docs"
    if not docs.exists():
        return metas
    for d in sorted(docs.iterdir()):
        mp = d / "meta.json"
        if not mp.exists():
            continue
        try:
            m = json.loads(mp.read_text(encoding="utf-8"))
        except Exception:
            continue
        metas.append({
            "doc_id": d.name,
            "sig": pub_sig(m.get("publisher", ""), m.get("title", "")),
            "year": year_of(m.get("published") or m.get("coverage") or m.get("url")),
            "publisher": m.get("publisher", ""),
            "title": m.get("title", ""),
        })
    return metas


def run_case(case: str) -> dict:
    gold = json.loads((EVAL / case / "gold.json").read_text(encoding="utf-8"))
    rep_path = REPORTS / f"{case}.json"
    rep = json.loads(rep_path.read_text(encoding="utf-8")) if rep_path.exists() else {}
    matched_ids = {g.get("id") for g in rep.get("gold_detail", [])}

    metas = load_doc_metas(case)
    sig_years: dict[str, set] = {}
    for m in metas:
        sig_years.setdefault(m["sig"], set()).add(m["year"])

    buckets = {"A_추출매칭실패": [], "B_판본불일치": [], "C_미발견미수집": []}
    for g in gold:
        if g.get("id") in matched_ids:
            continue  # 문단 매칭 성공 = 코퍼스有, 분해 대상 아님
        gsig = pub_sig(g.get("publisher", ""), g.get("title", ""))
        gyear = year_of(g.get("published"))
        label = g.get("title", "")[:55]
        row = {"id": g.get("id"), "sig": gsig, "year": gyear, "title": label}
        if gsig not in sig_years:
            buckets["C_미발견미수집"].append(row)
        else:
            years = sig_years[gsig]
            if gyear is None or gyear in years or None in years:
                buckets["A_추출매칭실패"].append(row)
            else:
                row["collected_years"] = sorted(y for y in years if y)
                buckets["B_판본불일치"].append(row)

    return {
        "case": case,
        "n_gold": len(gold),
        "n_matched_in_corpus": len(matched_ids),
        "n_not_in_corpus": len(gold) - len(matched_ids),
        "분해": {k: len(v) for k, v in buckets.items()},
        "상세": buckets,
        "수집_발행처": sorted(sig_years.keys()),
    }


def main():
    cases = sys.argv[1:] or DEFAULT_CASES
    OUT.mkdir(parents=True, exist_ok=True)
    rows = []
    for case in cases:
        try:
            r = run_case(case)
        except Exception as e:  # noqa: BLE001
            r = {"case": case, "error": repr(e)}
        (OUT / f"{case}.json").write_text(json.dumps(r, ensure_ascii=False, indent=2), encoding="utf-8")
        rows.append(r)

    # 콘솔 표
    print(f"\n{'사건':<11} {'gold':>5} {'코퍼스有':>7} {'A추출매칭':>9} {'B판본':>6} {'C미발견':>7}")
    print("-" * 52)
    for r in rows:
        if "error" in r:
            print(f"{r['case']:<11} ERROR {r['error'][:30]}")
            continue
        d = r["분해"]
        print(f"{r['case']:<11} {r['n_gold']:>5} {r['n_matched_in_corpus']:>7} "
              f"{d['A_추출매칭실패']:>9} {d['B_판본불일치']:>6} {d['C_미발견미수집']:>7}")

    # 마크다운 요약
    lines = ["# 코퍼스無 gold 단계 분해\n",
             "매칭 안 된 gold가 '어느 단계'에서 빠졌나. retrieval_eval 의 코퍼스無를 발행처/연도 메타로 재분류.\n",
             "- **A 추출·매칭 실패**: 같은 발행처+연도 수집했는데 문단 안 잡힘 → 발견·수집 성공, 추출/OCR/분절/임계값 문제",
             "- **B 판본 불일치**: 발행처는 수집, gold 연도와 다름 → '올바른 판본' 미수집",
             "- **C 미발견·미수집**: 그 발행처가 코퍼스에 아예 없음 → 진짜 발견/수집 실패\n",
             "| 사건 | gold | 코퍼스有 | A 추출·매칭 | B 판본 | C 미발견 |",
             "|---|--:|--:|--:|--:|--:|"]
    for r in rows:
        if "error" in r:
            continue
        d = r["분해"]
        lines.append(f"| {r['case']} | {r['n_gold']} | {r['n_matched_in_corpus']} | "
                     f"{d['A_추출매칭실패']} | {d['B_판본불일치']} | {d['C_미발견미수집']} |")
    lines += ["\n## 읽는 법\n",
              "- **A가 크면** 발견·수집은 되는데 문단 추출/매칭이 샌다 → ⑤문단추출·분절·OCR 또는 채점 매칭을 고친다(검색 이전).",
              "- **B가 크면** 질의가 '올바른 연도/판본'을 못 집는다 → 질문 구성·메타필터 문제(발견 단계).",
              "- **C가 크면** 그 소스를 아예 안 뒤졌다 → 소스 커버리지·질문 구성(발견 단계).",
              "\n주의: 발행처 매칭은 키워드 휴리스틱이다. 경계 사례는 `상세`의 예시로 직접 확인할 것."]
    (OUT / "SUMMARY.md").write_text("\n".join(lines), encoding="utf-8")
    print(f"\n저장: {OUT}/SUMMARY.md + 사건별 json")


if __name__ == "__main__":
    main()
