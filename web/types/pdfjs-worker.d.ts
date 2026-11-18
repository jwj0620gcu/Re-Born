// pdf.js 워커 모듈은 타입 선언이 없다. 서버 PDF 추출(lib/research/extract.ts)에서 globalThis.pdfjsWorker로만 넘긴다.
declare module "pdfjs-dist/legacy/build/pdf.worker.mjs" {
  export const WorkerMessageHandler: unknown;
}
