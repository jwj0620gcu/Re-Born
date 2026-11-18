// ESLint 설정 (flat config). Next.js 권장 규칙(core-web-vitals) + TypeScript.
// `next lint`는 Next.js 16에서 사라지므로 ESLint CLI(`npm run lint` = `eslint .`)로 돌린다.
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const config = [
  { ignores: [".next/**", "node_modules/**", "next-env.d.ts", "public/**"] },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
];

export default config;
