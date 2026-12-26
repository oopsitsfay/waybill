"use client";

import { useRef, useState } from "react";
import PayInvoice from "./PayInvoice";

export default function CheckFile({ children }: { children: React.ReactNode }) {
  const [opened, setOpened] = useState<{ count: number; document: unknown } | null>(null);
  const newest = useRef(0);

  async function open(file: File | undefined) {
    if (!file) return;
    const count = ++newest.current;
    setOpened(null);
    const text = file.size < 100_000 ? await file.text() : "";
    if (count !== newest.current) return; // another file was opened meanwhile
    // Anything unreadable goes to the check as null, which answers "do not pay".
    let document: unknown = null;
    try { document = JSON.parse(text); } catch { /* stays null */ }
    setOpened({ count, document });
  }

  return (
    <>
      <div className="narrow opener">
        {!opened && children}
        <label className="file">
          Choose an invoice file
          <input type="file" accept=".json,application/json" onChange={(e) => void open(e.target.files?.[0])} />
        </label>
      </div>
      {/* A new key per file, so nothing carries over from the last one. */}
      {opened && <PayInvoice key={opened.count} document={opened.document} />}
    </>
  );
}
