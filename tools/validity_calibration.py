#!/usr/bin/env python3
"""타당성 % 보정 검사 (채점자 전용 — 리서치 중 실행 금지, eval/을 읽는다).

질문: 도구가 계산한 카드 타당성 %가 높을수록 변호사가 실제 인용한 근거와 겹치는가?
라벨(변호사 판정 전 대리 지표):
  para_hit — 카드가 고른 문단에 정답 발췌가 들어 있다(같은 문서·다른 판·재인용 포함).
  doc_hit  — 카드 문서 어딘가에 정답 발췌가 있거나, 정답과 같은 발행처·같은 연도 문서다.
변호사가 "동등"으로 볼 정답 외 근거는 여기서 전부 miss로 잡히므로, 이 값은 하한이다.

사용: validity_calibration.py <사건ID> [<정답 사건ID>]
"""
import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("coi", ROOT / "tools" / "coi.py")
coi = importlib.util.module_from_spec(spec)
spec.loader.exec_module(coi)


def auc(pos, neg):
    if not pos or not neg:
        return None
    wins = sum((p > n) + 0.5 * (p == n) for p in pos for n in neg)
    return round(wins / (len(pos) * len(neg)), 3)


def main(case, gold_case):
    gold = [g for g in json.loads((ROOT / "eval" / gold_case / "gold.json").read_text(encoding="utf-8")) if g.get("excerpt")]
    selection = json.loads((coi.case_dir(case) / "selection.json").read_text(encoding="utf-8"))
    rows = []
    for n, item in enumerate(selection["evidence"], start=1):
        pct, _ = coi.validity(case, item)
        if pct is None:
            continue
        paragraphs = coi.paragraphs_of(case, item["doc_id"])
        chosen = [p for p in paragraphs if p["para_id"] in set(item["para_ids"])]
        meta = coi.meta_of(case, item["doc_id"])
        para_hit = doc_hit = False
        for g in gold:
            if coi.locate(g["excerpt"], chosen)[0]:
                para_hit = doc_hit = True
                break
            if coi.locate(g["excerpt"], paragraphs)[0] or coi.match_type(g, meta) == "same_document" and \
                    coi.word_set(g.get("title")) & coi.word_set(meta.get("title")):
                doc_hit = True
        rows.append({"n": n, "issue": item["issue_id"], "pct": pct, "stance": item["assessment"].get("stance"),
                     "para_hit": para_hit, "doc_hit": doc_hit, "publisher": meta.get("publisher"), "title": meta.get("title")})
    out = {"case": case, "cards": len(rows)}
    for label in ("para_hit", "doc_hit"):
        pos = [r["pct"] for r in rows if r[label]]
        neg = [r["pct"] for r in rows if not r[label]]
        out[label] = {"hits": len(pos), "mean_pct_hit": round(sum(pos) / len(pos), 1) if pos else None,
                      "mean_pct_miss": round(sum(neg) / len(neg), 1) if neg else None, "auc": auc(pos, neg)}
    buckets = [(0, 50), (50, 70), (70, 85), (85, 101)]
    out["buckets"] = []
    for lo, hi in buckets:
        b = [r for r in rows if lo <= r["pct"] < hi]
        out["buckets"].append({"range": f"{lo}-{hi - 1}", "cards": len(b),
                               "doc_hit_rate": round(sum(r["doc_hit"] for r in b) / len(b), 2) if b else None,
                               "para_hit_rate": round(sum(r["para_hit"] for r in b) / len(b), 2) if b else None})
    out["rows"] = rows
    path = ROOT / "reports" / "validity_calibration" / f"{case}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: v for k, v in out.items() if k != "rows"}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else sys.argv[1])
