"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { useToast } from "@/components/ui";

const LABEL: Record<string, string> = { new: "New", replied: "Replied", closed: "Closed" };

export function EnquiryStatus({ id, status }: { id: string; status: string }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function change(next: string) {
    setBusy(true);
    try {
      const res = await api<{ message: string }>(`/api/enquiries/${id}`, { status: next });
      toast.show(res.message);
      router.refresh();
    } catch (err) {
      toast.show((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <select className="select" aria-label="Status" value={status} disabled={busy} onChange={(e) => change(e.target.value)} style={{ minWidth: 110 }}>
      {Object.entries(LABEL).map(([k, v]) => (
        <option key={k} value={k}>{v}</option>
      ))}
    </select>
  );
}
