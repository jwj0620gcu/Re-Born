import { HEADLINE_SCRIPT } from "@/lib/headline";
import "./globals.css";
import type { Metadata } from "next";

const SITE_NAME = "COI 조사 에이전트 Record";
const SITE_DESCRIPTION = "난민 사건 사실관계와 쟁점으로 출신국정보(COI) 근거를 찾는 도구.";

// 아이콘·OG 이미지는 app/ 의 파일 규칙(favicon.ico, icon.png, apple-icon.png, opengraph-image.png)으로 붙는다.
// 원본은 design/brand/ — 고치면 render.sh 로 다시 만든다.
export const metadata: Metadata = {
  // 미리보기 이미지 주소는 절대 경로여야 메신저가 읽는다
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "https://record.io.kr"),
  title: SITE_NAME,
  description: SITE_DESCRIPTION,
  applicationName: "Record",
  openGraph: {
    type: "website",
    siteName: "Record",
    title: SITE_NAME,
    description: SITE_DESCRIPTION,
    url: "/",
    locale: "ko_KR",
  },
  twitter: { card: "summary_large_image", title: SITE_NAME, description: SITE_DESCRIPTION },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ko">
      <body>
        {children}
        {/* 첫 화면 제목(시간대 인사말)을 React가 준비되기 전에 바로 채운다 — lib/headline.ts */}
        <script dangerouslySetInnerHTML={{ __html: HEADLINE_SCRIPT }} />
      </body>
    </html>
  );
}
