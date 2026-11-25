import catalog from "../../collector/verified-sources.json";
import { canonUrl } from "./fetchDoc";
import type { Assessment } from "./types";
import type { CaseType } from "./sources";

interface VerifiedSource {
  url: string;
  title: string;
  country: string | null;
  publisher: string;
  tier: Assessment["source_tier"];
  series?: string;
  year?: number;
  keywords?: string;
  caseType?: CaseType;
  historical?: boolean;
  publicCopy?: boolean;
  aliases?: string[];
  copy?: { url: string; sha256: string };
}

export const VERIFIED_SOURCES = catalog as readonly VerifiedSource[];
const byUrl = new Map(VERIFIED_SOURCES.flatMap((source) =>
  [source.url, ...(source.aliases ?? []), ...(source.copy ? [source.copy.url] : [])]
    .map((url) => [canonUrl(url), source] as const),
));

export function verifiedSource(url: string): VerifiedSource | undefined {
  return byUrl.get(canonUrl(url));
}
