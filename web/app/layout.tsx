import { HEADLINE_SCRIPT } from "@/lib/headline";
import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "어필 COI 근거 조사",
  description: "난민 사건 사실관계와 쟁점으로 출신국정보(COI) 근거를 찾는 도구.",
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
