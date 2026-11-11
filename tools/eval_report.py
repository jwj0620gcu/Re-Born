#!/usr/bin/env python3
"""사건별 채점 결과를 호증 단위로 묶어 보여 준다. 사용: eval_report.py <사건ID>"""
import collections
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ORDER = ["selected", "read_not_selected", "indexed_not_read", "discovered_access_failed",
         "discovered_not_collected", "not_discovered", "not_found_url_unknown"]


def main(case, gold_case=None):
    gold_case = gold_case or case
    gold_path = ROOT / "eval" / gold_case / "gold.json"
    gold = [g for g in json.loads(gold_path.read_text(encoding="utf-8")) if g.get("excerpt")]
    filtered = ROOT / "eval" / gold_case / f"gold_scored_{case}.json"
    filtered.write_text(json.dumps(gold, ensure_ascii=False), encoding="utf-8")
    result = subprocess.run([sys.executable, "-I", str(ROOT / "tools" / "coi.py"), "score", "--case", case,
                             "--gold", str(filtered), "--selection", str(ROOT / "cases" / case / "selection.json")],
                            capture_output=True, text=True, check=True)
    report = json.loads(result.stdout)
    stage = {item["id"]: item["stage"] for item in report["items"]}
    match = {item["id"]: item["match"] for item in report["items"]}
    print(f"[{case}] 문단 {report['gold']}개, 선택 {report['selected']}개, 재현율 {report['recall']}")
    print("단계 분포:", {k: report["stages"][k] for k in ORDER if k in report["stages"]})

    def line(title, items):
        total = len(items)
        exact = sum(stage[i["id"]] == "selected" and match[i["id"]] == "same_document" for i in items)
        loose = sum(stage[i["id"]] == "selected" for i in items)
        reached = sum(match[i["id"]] == "same_document" for i in items)
        rate = f"{exact / total:.1%}" if total else "-"
        print(f"  {title}: 총 {total} | 같은 문서·문단 선택 {exact} ({rate}) | 재인용·다른 판 포함 선택 {loose} | 같은 문서 원문 확보 {reached}")

    lawyer = [g for g in gold if g.get("scope") == "excerpt"]
    print("\n핵심 지표")
    line("변호사가 발췌한 문단 (excerpt)", lawyer)
    line("  그중 국가정황·뉴스", [g for g in lawyer if g.get("kind") in ("coi", "news")])
    line("  그중 법리·판례·연구", [g for g in lawyer if g.get("kind") not in ("coi", "news")])
    line("추출자가 고른 문단 (전문 번역·문서 제출, 참고용)", [g for g in gold if g.get("scope") != "excerpt"])

    for label, key in (("종류", "kind"), ("범위", "scope")):
        groups = collections.defaultdict(collections.Counter)
        for item in gold:
            groups[item.get(key)][stage[item["id"]]] += 1
        print(f"\n{label}별")
        for name, counts in sorted(groups.items(), key=lambda kv: str(kv[0])):
            total = sum(counts.values())
            print(f"  {name}: {counts['selected']}/{total} 선택, {dict(counts)}")

    exhibits = collections.defaultdict(list)
    for item in gold:
        exhibits[item.get("exhibit") or item.get("title")].append(item)
    print("\n호증별 (최고 도달 단계)")
    found = 0
    for name, items in exhibits.items():
        best = min((stage[i["id"]] for i in items), key=ORDER.index)
        selected = sum(stage[i["id"]] == "selected" for i in items)
        same = any(match[i["id"]] == "same_document" for i in items)
        found += same
        first = items[0]
        print(f"  {name} | {first.get('publisher')} | {first.get('published')} | {first.get('kind')} | "
              f"{selected}/{len(items)} | {best} | 원문확보={'Y' if same else 'N'} | {str(first.get('title'))[:50]}")
    print(f"\n문서 수준: 같은 문서 원문 확보 {found}/{len(exhibits)} 호증")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
