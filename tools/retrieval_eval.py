#!/usr/bin/env python3
"""의미검색(dense) 재현율 실측.

목적: coi.py의 regex 검색이 못 찾는 변호사 gold 문단을, 밀집 임베딩 의미검색은
상위 몇 위에 띄우는가를 사건별로 잰다. 핵심은 실패 단계의 분리다.

  (1) gold 문단이 수집 코퍼스에 아예 없음  -> 발견/수집 실패 (검색 문제 아님)
  (2) gold 문단이 코퍼스에 있는데 상위에 안 뜸 -> 검색(⑥) 실패
  (3) gold 문단이 코퍼스에 있고 상위 k에 뜸   -> 검색이 작동

이 스크립트는 리서치가 아니라 측정이다. eval/gold 는 채점 기준으로만 읽고,
결과를 리서치 입력이나 검색어로 되돌리지 않는다.

질의 두 종류로 각각 측정한다.
  - ko_issues : issues(_given).md 의 한글 쟁점 (PRD §13 교차언어 상황)
  - en_ledger : ledger.jsonl 에 기록된 영어 검색 질의 (에이전트가 실제 쓴 질의)

사용: .venv/bin/python -I tools/retrieval_eval.py [case1 case2 ...]
환경변수: MODEL (기본 BAAI/bge-m3), MATCH_THRESHOLD (기본 0.5)
"""
from __future__ import annotations

import json
import os
import re
import sys
import hashlib
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CASES = ROOT / "cases"
EVAL = ROOT / "eval"
OUT = ROOT / "reports" / "retrieval_eval"
CACHE = OUT / "cache"

DEFAULT_CASES = ["samuel", "mukhtar", "nahid", "navid", "sabrina", "samuel_v2"]
KS = [5, 10, 20, 50, 100]
MODEL = os.environ.get("MODEL", "BAAI/bge-m3")
MATCH_THRESHOLD = float(os.environ.get("MATCH_THRESHOLD", "0.5"))
MIN_PARA_CHARS = 40


def log(*a):
    print(f"[{time.strftime('%H:%M:%S')}]", *a, flush=True)


def norm(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").lower()).strip()


def shingles(text: str, n: int = 5) -> set:
    w = norm(text).split()
    if len(w) < n:
        return {" ".join(w)} if w else set()
    return {" ".join(w[i : i + n]) for i in range(len(w) - n + 1)}


# ---- 코퍼스 로드 --------------------------------------------------------------
def load_corpus(case: str):
    paras = []  # (doc_id, para_id, text)
    docs_dir = CASES / case / "docs"
    if not docs_dir.is_dir():
        return paras
    for pj in sorted(docs_dir.glob("*/paragraphs.jsonl")):
        doc_id = pj.parent.name
        for line in pj.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line:
                continue
            try:
                o = json.loads(line)
            except json.JSONDecodeError:
                continue
            t = (o.get("text") or "").strip()
            if len(t) < MIN_PARA_CHARS:
                continue
            paras.append((doc_id, o.get("para_id"), t))
    return paras


# ---- 질의 로드 ---------------------------------------------------------------
def load_ko_issues(case: str):
    for name in ("issues_given.md", "issues.md"):
        p = CASES / case / name
        if p.exists():
            out = []
            for ln in p.read_text(encoding="utf-8").splitlines():
                m = re.match(r"^\s*\d+\.\s+(.*)$", ln)
                if m:
                    q = m.group(1).replace("**", "").replace("★", "").strip()
                    if len(q) >= 6:
                        out.append(q)
            if out:
                return out
    return []


def load_en_ledger(case: str):
    p = CASES / case / "ledger.jsonl"
    if not p.exists():
        return []
    seen, out = set(), []
    for ln in p.read_text(encoding="utf-8").splitlines():
        ln = ln.strip()
        if not ln:
            continue
        try:
            o = json.loads(ln)
        except json.JSONDecodeError:
            continue
        if o.get("event") == "query":
            q = (o.get("query") or "").strip()
            if q and q not in seen:
                seen.add(q)
                out.append(q)
    return out


def load_gold(case: str):
    p = EVAL / case / "gold.json"
    if not p.exists():
        return []
    try:
        rows = json.loads(p.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return []
    return [g for g in rows if (g.get("excerpt") or "").strip()]


# ---- gold -> 코퍼스 매칭 ------------------------------------------------------
def match_gold(gold, para_shingles):
    """각 gold excerpt 를 코퍼스 문단에 매칭. 반환: list of dict."""
    results = []
    for g in gold:
        gs = shingles(g["excerpt"])
        if not gs:
            results.append({"gold": g, "para_idx": None, "score": 0.0})
            continue
        best_idx, best = None, 0.0
        for idx, ps in enumerate(para_shingles):
            if not ps:
                continue
            inter = len(gs & ps)
            if inter == 0:
                continue
            score = inter / len(gs)  # gold 가 문단에 얼마나 담겼나(containment)
            if score > best:
                best, best_idx = score, idx
        results.append(
            {"gold": g, "para_idx": best_idx if best >= MATCH_THRESHOLD else None, "score": round(best, 3)}
        )
    return results


# ---- 임베딩 (캐시) -----------------------------------------------------------
def embed_corpus(model, case, texts):
    CACHE.mkdir(parents=True, exist_ok=True)
    h = hashlib.sha1(("|".join([MODEL, str(len(texts))]) + (texts[0] if texts else "")).encode("utf-8")).hexdigest()[:12]
    npy = CACHE / f"{case}_{h}.npy"
    import numpy as np
    if npy.exists():
        log(f"  코퍼스 임베딩 캐시 사용: {npy.name}")
        return np.load(npy)
    log(f"  코퍼스 임베딩 {len(texts)}문단 … (device={model.device}, max_seq={model.max_seq_length})")
    chunks = []
    CHUNK = 512
    t0 = time.time()
    for i in range(0, len(texts), CHUNK):
        part = texts[i:i + CHUNK]
        e = model.encode(part, batch_size=16, normalize_embeddings=True, show_progress_bar=False)
        chunks.append(np.asarray(e, dtype="float32"))
        done = min(i + CHUNK, len(texts))
        log(f"    {done}/{len(texts)} ({done * 100 // len(texts)}%) {time.time() - t0:.0f}s")
    emb = np.concatenate(chunks, axis=0)
    np.save(npy, emb)
    return emb


def ranks_for(corpus_emb, query_emb, gold_idxs):
    """각 gold 문단 idx 의, 질의별 최소 순위(0-base)."""
    import numpy as np
    sims = corpus_emb @ query_emb.T  # (N, Q)
    out = {}
    for gi in gold_idxs:
        row = sims[gi]  # (Q,)
        # 질의 j 에서의 순위 = 점수가 더 높은 문단 수
        best = None
        for j in range(sims.shape[1]):
            r = int((sims[:, j] > row[j]).sum())
            best = r if best is None else min(best, r)
        out[gi] = best
    return out


def recall_at(ranks, k):
    if not ranks:
        return None
    hit = sum(1 for r in ranks.values() if r is not None and r < k)
    return round(hit / len(ranks), 3)


def run_case(model, case):
    log(f"== {case} ==")
    corpus = load_corpus(case)
    gold = load_gold(case)
    ko = load_ko_issues(case)
    en = load_en_ledger(case)
    log(f"  문단 {len(corpus)} | gold(excerpt) {len(gold)} | ko쟁점 {len(ko)} | en질의 {len(en)}")
    if not corpus or not gold:
        return {"case": case, "error": "코퍼스 또는 gold 없음", "n_paras": len(corpus), "n_gold": len(gold)}

    texts = [t for (_, _, t) in corpus]
    para_shingles = [shingles(t) for t in texts]
    matched = match_gold(gold, para_shingles)
    in_corpus = [m for m in matched if m["para_idx"] is not None]
    log(f"  코퍼스에 있는 gold {len(in_corpus)}/{len(gold)} (나머지는 발견/수집 실패)")

    result = {
        "case": case,
        "model": MODEL,
        "n_paras": len(corpus),
        "n_gold": len(gold),
        "n_gold_in_corpus": len(in_corpus),
        "n_gold_not_in_corpus": len(gold) - len(in_corpus),
        "queries": {"ko_issues": len(ko), "en_ledger": len(en)},
        "recall": {},
        "gold_detail": [],
        "not_in_corpus": [
            {"id": m["gold"].get("id"), "title": m["gold"].get("title"), "best_match_score": m["score"]}
            for m in matched if m["para_idx"] is None
        ],
    }

    if not in_corpus:
        log("  코퍼스에 매칭된 gold 없음 -> 검색 측정 생략(발견/수집 단계 문제)")
        result["recall"] = {src: {f"@{k}": None for k in KS} for src in ("ko_issues", "en_ledger", "all")}
        return result

    import numpy as np
    corpus_emb = embed_corpus(model, case, texts)
    gold_idxs = [m["para_idx"] for m in in_corpus]

    sources = {"ko_issues": ko, "en_ledger": en, "all": ko + en}
    rank_by_src = {}
    for src, qs in sources.items():
        if not qs:
            rank_by_src[src] = {gi: None for gi in gold_idxs}
            result["recall"][src] = {f"@{k}": None for k in KS}
            continue
        q_emb = np.asarray(model.encode(qs, batch_size=32, normalize_embeddings=True, show_progress_bar=False), dtype="float32")
        ranks = ranks_for(corpus_emb, q_emb, gold_idxs)
        rank_by_src[src] = ranks
        result["recall"][src] = {f"@{k}": recall_at(ranks, k) for k in KS}
        log(f"  [{src}] recall " + " ".join(f"@{k}={result['recall'][src][f'@{k}']}" for k in KS))

    for m in in_corpus:
        gi = m["para_idx"]
        doc_id, para_id, _ = corpus[gi]
        result["gold_detail"].append({
            "id": m["gold"].get("id"),
            "title": m["gold"].get("title"),
            "match_score": m["score"],
            "doc_id": doc_id,
            "para_id": para_id,
            "best_rank": {src: rank_by_src[src].get(gi) for src in sources},
        })
    return result


def main():
    cases = sys.argv[1:] or DEFAULT_CASES
    OUT.mkdir(parents=True, exist_ok=True)
    log(f"모델 로드: {MODEL} (최초 실행 시 다운로드)")
    import torch
    from sentence_transformers import SentenceTransformer
    dev = "mps" if torch.backends.mps.is_available() else "cpu"
    model = SentenceTransformer(MODEL, device=dev)
    model.max_seq_length = 512  # 문단/질의 모두 짧다 — 8192 기본값은 CPU/MPS에서 비현실적으로 느림
    log(f"모델 준비 완료 (device={dev}, max_seq_length={model.max_seq_length})")

    all_results = []
    for case in cases:
        try:
            r = run_case(model, case)
        except Exception as e:  # noqa: BLE001 — 한 사건 실패가 전체를 죽이지 않게
            log(f"  !! {case} 실패: {e!r}")
            r = {"case": case, "error": repr(e)}
        all_results.append(r)
        (OUT / f"{case}.json").write_text(json.dumps(r, ensure_ascii=False, indent=2), encoding="utf-8")
        log(f"  저장: reports/retrieval_eval/{case}.json")

    write_summary(all_results)
    log("완료.")


def write_summary(results):
    lines = ["# 의미검색 재현율 실측", "", f"모델: `{MODEL}` · 매칭 임계값 {MATCH_THRESHOLD}", ""]
    lines += [
        "핵심 구분: **코퍼스에 있는 gold**만 검색 재현율의 분모다. "
        "코퍼스에 없는 gold는 발견/수집 단계 실패이므로 검색으로 풀 수 없다.",
        "",
        "| 사건 | 문단 | gold | 코퍼스有 | 코퍼스無(수집실패) | ko R@10 | ko R@50 | en R@10 | en R@50 | all R@50 |",
        "|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|",
    ]
    def cell(r, src, k):
        v = (r.get("recall", {}).get(src) or {}).get(f"@{k}")
        return "-" if v is None else f"{v:.2f}"
    for r in results:
        if r.get("error"):
            lines.append(f"| {r['case']} | — | — | — | — | — | — | — | — | — |")
            continue
        lines.append(
            f"| {r['case']} | {r['n_paras']} | {r['n_gold']} | {r['n_gold_in_corpus']} | "
            f"{r['n_gold_not_in_corpus']} | {cell(r,'ko_issues',10)} | {cell(r,'ko_issues',50)} | "
            f"{cell(r,'en_ledger',10)} | {cell(r,'en_ledger',50)} | {cell(r,'all',50)} |"
        )
    lines += ["", "## 읽는 법", "",
              "- `코퍼스無`가 크면 → 지금 병목은 검색이 아니라 **발견/수집**이다. RAG를 붙여도 그 gold는 못 찾는다.",
              "- `코퍼스有`인데 `R@50`이 낮으면 → **검색(⑥) 자체가 약함**. 리랭커·질의 개선이 필요.",
              "- `ko` vs `en` 차이 → 한글 쟁점 질의가 영어 인덱스에서 얼마나 불리한지(§13).",
              "", "사건별 상세는 `reports/retrieval_eval/<사건>.json` 의 `gold_detail`(문단별 순위) 참고.",
              ]
    (OUT / "SUMMARY.md").write_text("\n".join(lines), encoding="utf-8")
    log("요약: reports/retrieval_eval/SUMMARY.md")


if __name__ == "__main__":
    main()
