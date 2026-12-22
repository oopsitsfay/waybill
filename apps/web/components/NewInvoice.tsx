"use client";

import { useActionState, useState } from "react";
import { createInvoiceAction } from "@/app/actions";
import { formatAmount, parseAmount } from "@/lib/format";

const blank = { description: "", amount: "" };

export default function NewInvoice() {
  const [state, action, pending] = useActionState(createInvoiceAction, { error: "" });
  const [customer, setCustomer] = useState("");
  const [note, setNote] = useState("");
  const [days, setDays] = useState("14");
  const [lines, setLines] = useState([blank]);
  const change = (i: number, part: Partial<typeof blank>) =>
    setLines(lines.map((line, j) => (i === j ? { ...line, ...part } : line)));

  let total = "";
  try { total = formatAmount(lines.reduce((sum, line) => sum + parseAmount(line.amount), 0n)); } catch { /* not filled in yet */ }

  return (
    <form action={action} className="panel">
      <h2>New invoice</h2>
      <label>Customer<input name="customer" required maxLength={120} value={customer} onChange={(e) => setCustomer(e.target.value)} /></label>
      <fieldset>
        <legend>Items</legend>
        {lines.map((line, i) => (
          <div className="line" key={i}>
            <input name="description" aria-label={`Item ${i + 1} description`} placeholder="Description" required maxLength={200}
              value={line.description} onChange={(e) => change(i, { description: e.target.value })} />
            <input name="amount" aria-label={`Item ${i + 1} amount in XLM`} placeholder="XLM" inputMode="decimal" required
              value={line.amount} onChange={(e) => change(i, { amount: e.target.value })} />
            {lines.length > 1 && (
              <button type="button" className="quiet" aria-label={`Remove item ${i + 1}`}
                onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button>
            )}
          </div>
        ))}
        {lines.length < 20 && <button type="button" className="quiet" onClick={() => setLines([...lines, blank])}>Add an item</button>}
      </fieldset>
      <label>Note<textarea name="note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <label>Days to pay<input name="days" type="number" min={1} max={365} required value={days} onChange={(e) => setDays(e.target.value)} /></label>
      {total && <p>Total <strong>{total} XLM</strong></p>}
      <button disabled={pending}>{pending ? "Signing…" : "Create and sign"}</button>
      {state.error && <p className="error" role="alert">{state.error}</p>}
    </form>
  );
}
