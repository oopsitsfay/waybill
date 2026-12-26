"use client";

import { useRef, useState } from "react";
import type { FileCheck, Reminder } from "@/agent/tools";
import type { Draft } from "@/lib/draft";
import CopyLink from "./CopyLink";
import NewInvoice from "./NewInvoice";

interface Result { count: number; check?: FileCheck | null; answer?: string; invoices?: Draft[]; reminders?: Reminder[]; error?: string }

const HEADINGS: Record<FileCheck["state"], string> = {
  "do-not-pay": "Rejected", unreachable: "Couldn't check this file", expired: "Too late to pay", void: "Cancelled",
  verified: "The signature is right", paid: "The signature is right",
};
const IDEAS = ["Who is late?", "Which invoices are part-paid or overpaid?", "Write reminders for everyone who is late"];

export default function Assistant() {
  const [question, setQuestion] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const count = useRef(0);

  async function send(text: string) {
    setBusy(true);
    setResult(null);
    const next = { count: ++count.current };
    try {
      const body = { question: text || "Why was this invoice rejected?", ...(file && { file: file.size < 100_000 ? await file.text() : "" }) };
      const response = await fetch("/api/agent", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      if (response.redirected) return location.assign("/login");
      setResult({ ...next, ...(await response.json()) });
    } catch {
      setResult({ ...next, error: "The assistant didn't answer. Try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form className="panel" onSubmit={(e) => { e.preventDefault(); void send(question.trim()); }}>
        <label>What do you need?
          <textarea rows={3} maxLength={2000} value={question} onChange={(e) => setQuestion(e.target.value)}
            placeholder="Draft an invoice for Ada, 40 XLM for a logo" />
        </label>
        <label>Invoice file to explain, if you have one
          <input type="file" accept=".json,application/json" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <button disabled={busy || (!question.trim() && !file)}>{busy ? "Working…" : "Ask"}</button>
      </form>
      <div className="choices ideas">
        {IDEAS.map((idea) => (
          <button key={idea} type="button" className="quiet" disabled={busy} onClick={() => { setQuestion(idea); void send(idea); }}>{idea}</button>
        ))}
      </div>
      <div aria-live="polite">
        {busy && <p>This can take up to a minute.</p>}
        {result?.check && (
          <section className="caution">
            <h2>{HEADINGS[result.check.state]}</h2>
            <p>{result.check.reason}</p>
            {result.check.changed.length > 0 && <ul>{result.check.changed.map((line) => <li key={line}>{line}</li>)}</ul>}
          </section>
        )}
        {result?.error && <p className="error" role="alert">{result.error}</p>}
        {result?.answer && <p className="note answer">{result.answer}</p>}
      </div>
      {result?.reminders?.map((r, i) => (
        <section className="pay" key={`${result.count}-r${i}`}>
          <h2>Reminder for {r.customer}</h2>
          <p>{r.left} left. {r.late ? "Was due" : "Pay by"} {r.payBy}.</p>
          {r.late && <p className="caution">This invoice no longer takes payment. Create a new one for what&apos;s left and send its link too.</p>}
          <p className="note">{r.message}</p>
          <CopyLink url={r.message} label="Copy reminder" />
        </section>
      ))}
      {result?.invoices?.map((draft, i) => (
        <div className="pay" key={`${result.count}-i${i}`}><NewInvoice draft={draft} /></div>
      ))}
    </>
  );
}
