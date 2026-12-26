"use client";

import { useRef, useState } from "react";
import type { InvoiceFields } from "@invoice-vault/signing";
import { formatAmount, parseAmount } from "@/lib/format";
import Seal from "./Seal";
import s from "./SealDemo.module.css";

// A real ML-DSA-65 signature, made and checked in the visitor's browser with a key that is thrown away.
// It never touches a vault, so the page must not call the result payable.
interface Sealed {
  message: (fields: InvoiceFields) => Uint8Array;
  check: (message: Uint8Array) => boolean;
  fields: (customer: string, item: string, amount: bigint, days: number) => InvoiceFields;
  address: string; size: number;
}
interface Copy { customer: string; item: string; amount: bigint; days: number }

const CHEATS: { name: string; change: (copy: Copy) => Copy }[] = [
  { name: "Add a zero to the amount", change: (c) => ({ ...c, amount: c.amount * 10n }) },
  { name: "Change what it's for", change: (c) => ({ ...c, item: "Consulting" }) },
  { name: "Bill someone else", change: (c) => ({ ...c, customer: "Somebody Else" }) },
  { name: "Give it 100 more days", change: (c) => ({ ...c, days: c.days + 100 }) },
];

async function seal(copy: Copy, vault: string, token: string): Promise<Sealed> {
  const [signing, { Networks }] = await Promise.all([import("@invoice-vault/signing"), import("@stellar/stellar-sdk")]);
  const { publicKey, secretKey } = signing.keysFromSeed(crypto.getRandomValues(new Uint8Array(32)));
  const [id, salt, now] = [signing.newInvoiceId(), signing.newSalt(), Math.floor(Date.now() / 1000)];
  const fields = (customer: string, item: string, amount: bigint, days: number) => ({
    id, token, amount, expires_at: BigInt(now + days * 86_400),
    details_hash: signing.hashDetails(JSON.stringify({ customer, item }), salt),
  });
  const message = (f: InvoiceFields) => signing.buildMessage(signing.networkId(Networks.TESTNET), vault, f);
  const signature = signing.signInvoice(message(fields(copy.customer, copy.item, copy.amount, copy.days)), secretKey);
  return {
    fields, message, check: (m) => signing.checkInvoice(signature, m, publicKey),
    address: signing.invoiceAddress(vault, id), size: signature.length,
  };
}

export default function SealDemo({ vault, token }: { vault: string; token: string }) {
  const [customer, setCustomer] = useState("Ada");
  const [item, setItem] = useState("Logo design");
  const [amount, setAmount] = useState("50");
  const [sealed, setSealed] = useState<Sealed | null>(null);
  const [copy, setCopy] = useState<Copy | null>(null);
  const [original, setOriginal] = useState<Copy | null>(null);
  const [genuine, setGenuine] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const result = useRef<HTMLElement>(null);

  async function make(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const units = parseAmount(amount);
      if (units === 0n) throw new Error("Enter an amount above zero.");
      const first = { customer: customer.trim(), item: item.trim(), amount: units, days: 14 };
      const made = await seal(first, vault, token);
      setSealed(made); setCopy(first); setOriginal(first);
      setGenuine(made.check(made.message(made.fields(first.customer, first.item, first.amount, first.days))));
      requestAnimationFrame(() => result.current?.focus());
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work. Try again.");
    }
    setBusy(false);
  }

  // Every tap runs the signature check again on what the invoice says now.
  function show(next: Copy) {
    setCopy(next);
    setGenuine(sealed!.check(sealed!.message(sealed!.fields(next.customer, next.item, next.amount, next.days))));
  }

  if (!sealed || !copy || !original) {
    return (
      <form className={s.form} onSubmit={make}>
        <label>Who is it for?<input required maxLength={40} value={customer} onChange={(e) => setCustomer(e.target.value)} /></label>
        <label>What for?<input required maxLength={60} value={item} onChange={(e) => setItem(e.target.value)} /></label>
        <label>How much, in XLM?<input required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <button disabled={busy}>{busy ? "Sealing…" : "Sign and seal it"}</button>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    );
  }

  const changed = (key: keyof Copy) => (copy[key] === original[key] ? undefined : s.changed);
  return (
    <div className={s.play}>
      <article className={`${s.invoice} ${genuine ? s.whole : s.broken}`} ref={result} tabIndex={-1} aria-label="Your invoice">
        <div className={s.verdict} role="status">
          <strong>{genuine ? "Verified" : "Do not pay"}</strong>
          <span>{genuine ? "Nothing has changed since you signed it." : "It was changed after you signed it."}</span>
        </div>
        <dl>
          <div><dt>For</dt><dd className={changed("customer")}>{copy.customer}</dd></div>
          <div><dt>Item</dt><dd className={changed("item")}>{copy.item}</dd></div>
          <div><dt>Pay within</dt><dd className={changed("days")}>{copy.days} days</dd></div>
          <div className={s.total}><dt>Total</dt><dd className={changed("amount")}>{formatAmount(copy.amount)} XLM</dd></div>
        </dl>
        <p className={s.address}><span>Its own Stellar address</span>{sealed.address}</p>
        <Seal className={s.seal} broken={!genuine} />
      </article>
      <div className={s.cheats}>
        <h3>Now cheat</h3>
        {CHEATS.map(({ name, change }) => <button key={name} type="button" onClick={() => show(change(original))}>{name}</button>)}
        <button type="button" className={s.back} disabled={genuine} onClick={() => show(original)}>Put it back</button>
        <button type="button" className={s.again} onClick={() => setSealed(null)}>Make another</button>
        <p>
          That is a real ML-DSA-65 signature, {sealed.size.toLocaleString("en")} bytes long, made and checked in your
          browser with a key used only here. It isn&apos;t a payable invoice.
        </p>
      </div>
    </div>
  );
}
