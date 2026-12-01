import type { Dispatch, SetStateAction } from "react";
import { readFileText } from "@/lib/deid";
import { createOcr, type FileOcr } from "@/lib/ocr";

/** 한 파일의 최대 크기 */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25MB

/** 파일 고르기 창에서 받는 형식 (업로드 화면과 인터뷰 화면이 같이 쓴다) */
export const UPLOAD_ACCEPT =
  ".pdf,application/pdf,.hwp,.hwpx,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.jpg,.jpeg,.png,image/jpeg,image/png";

export interface UploadItem {
  id: string;
  name: string;
  size: number;
  status: "reading" | "ready" | "error";
  pct: number;
  text: string;
  file?: File;
  /** 스캔 PDF·사진 — pages가 없으면(OCR로도 못 읽음) 준비됨으로 두되 분석하지 않는다 */
  scan?: boolean;
  /** OCR로 읽은 쪽들 (스캔본은 모든 쪽, 글자 PDF에 섞인 이미지 쪽은 그 쪽만) */
  pages?: FileOcr;
  /** OCR 진행 — n/m쪽째 읽는 중 */
  ocrAt?: [number, number];
  reason?: string;
}

/** 다 읽은 자료 묶음 — 비식별 단계로 넘기는 값 */
export interface Material {
  /** 글자를 읽은 문서를 올린 순서대로 잇고, 입력창에 적은 글을 맨 뒤에 붙인 것 */
  text: string;
  name: string;
  /** 글자를 읽은 문서들 */
  files: File[];
  /** 스캔본·사진 전부 (쪽 이미지에서 끌어서 가린다) */
  scans: File[];
  /** OCR로 읽은 스캔본의 쪽 글자·낱말 상자 — 미리보기가 다시 읽지 않고 그대로 쓴다 */
  ocrPages: Map<File, FileOcr>;
}

/**
 * 파일들을 브라우저에서 읽어 목록(items)에 넣는다. 스캔본·사진은 이 기기 안에서 OCR로 읽는다.
 * 목록에 넣은 항목 id를 바로 돌려준다 — 읽기가 끝났는지는 목록의 status로 본다.
 */
export function readUploads(files: File[], setItems: Dispatch<SetStateAction<UploadItem[]>>): string[] {
  const patch = (id: string, next: Partial<UploadItem>) =>
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...next } : it)));
  const jobs = files.map((file) => ({
    file,
    id: `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  }));
  setItems((prev) => [
    ...prev,
    ...jobs.map(({ file, id }): UploadItem =>
      file.size > MAX_UPLOAD_BYTES
        ? { id, name: file.name, size: file.size, status: "error", pct: 0, text: "", reason: "파일이 25MB를 넘어요. 용량을 줄이거나 나눠서 다시 올려 주세요." }
        : { id, name: file.name, size: file.size, status: "reading", pct: 0, text: "", file },
    ),
  ]);
  void (async () => {
    // OCR worker는 이 묶음에 하나 — 스캔본·사진이 나올 때 처음 만들고, 다 읽으면 끝낸다
    const ocr = createOcr();
    try {
      for (const { file, id } of jobs) {
        if (file.size > MAX_UPLOAD_BYTES) continue;
        try {
          const res = await readFileText(file, (pct) => patch(id, { pct }), { ocr, onPage: (n, m) => patch(id, { ocrAt: [n, m] }) });
          if (res.supported) patch(id, { status: "ready", pct: 100, text: res.text, scan: res.scan, pages: res.pages, ocrAt: undefined });
          else patch(id, { status: "error", reason: res.reason ?? "이 파일을 읽지 못했어요. 글자를 선택할 수 있는 PDF·HWP·HWPX·DOCX인지 확인하고 다시 올려 주세요." });
        } catch {
          patch(id, { status: "error", reason: "이 파일을 읽지 못했어요. 다시 올려 주세요." });
        }
      }
    } finally {
      await ocr.end();
    }
  })();
  return jobs.map(({ id }) => id);
}

/** 다 읽은 파일과 입력창에 적은 글을 비식별 단계로 넘길 자료로 묶는다 */
export function materialOf(items: UploadItem[], note: string): Material {
  const ready = items.filter((i) => i.status === "ready");
  const texts = ready.filter((i) => !i.scan || i.pages);
  const typed = note.trim();
  // 적은 글은 맨 뒤에 — 비식별 미리보기가 "문서에서 n번째 등장"으로 자리를 세므로, 앞에 붙이면 파일 쪽 순번이 밀린다
  const text = [...texts.map((i) => i.text), typed].filter(Boolean).join("\n\n");
  const name = ready.length === 0 ? "직접 입력" : ready.length === 1 ? ready[0].name : `${ready.length}개 문서`;
  const filesOf = (list: UploadItem[]) => list.map((i) => i.file).filter((f): f is File => !!f);
  return {
    text,
    name,
    files: filesOf(texts),
    scans: filesOf(ready.filter((i) => i.scan)),
    ocrPages: new Map(ready.flatMap((i) => (i.file && i.pages ? [[i.file, i.pages] as const] : []))),
  };
}
