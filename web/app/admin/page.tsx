import type { Metadata } from "next";
import AdminApp from "@/components/access/AdminApp";

export const metadata: Metadata = { title: "운영자 · COI 조사 에이전트 Record", robots: { index: false, follow: false } };

export default function AdminPage() {
  return <AdminApp />;
}
