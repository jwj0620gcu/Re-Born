import type { OriginalChunk } from "./types";

export interface PartialOriginal {
  parts: Uint8Array<ArrayBuffer>[];
  received: number;
  total: number;
}

/** 한 문서의 조각이 처음부터 끝까지 순서대로 도착한 경우에만 원본으로 넘긴다. */
export function collectOriginalChunk(partials: Map<string, PartialOriginal>, chunk: OriginalChunk): Blob | undefined {
  const { sha256, offset, total, base64 } = chunk;
  if (!/^[a-f0-9]{64}$/.test(sha256) || !Number.isSafeInteger(total) || total <= 0 || typeof base64 !== "string") return;
  const pending: PartialOriginal | undefined = offset === 0 ? { parts: [], received: 0, total } : partials.get(sha256);
  if (!pending || pending.received !== offset || pending.total !== total) return;
  let decoded: string;
  try {
    decoded = atob(base64);
  } catch {
    return;
  }
  if (!decoded.length || offset + decoded.length > total) return;
  pending.parts.push(Uint8Array.from(decoded, byte => byte.charCodeAt(0)));
  pending.received += decoded.length;
  if (pending.received === total) {
    partials.delete(sha256);
    return new Blob(pending.parts);
  }
  partials.set(sha256, pending);
}
