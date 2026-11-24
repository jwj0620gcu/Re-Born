import type { Metadata } from "next";
import AdminApp from "@/components/access/AdminApp";

export const metadata: Metadata = { title: "운영자 · 어필 COI 근거 조사", robots: { index: false, follow: false } };

export default function AdminPage() {
  return <AdminApp />;
}
