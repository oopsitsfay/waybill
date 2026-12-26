"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { submitCall } from "@/lib/call";
import { explorer } from "@/lib/config";
import type { InvoiceDocument } from "@/lib/document";
import { formatAmount, formatDate, parseAmount, shorten } from "@/lib/format";
import { preparePayment } from "@/lib/pay";
import { verify, type Verdict } from "@/lib/verify";
import { connectAlbedo, connectVarial, createTestWallet, loadAlbedo, type Wallet } from "@/lib/wallet";
import Seal from "./Seal";
import s from "./PayInvoice.module.css";

type Checked = Extract<Verdict, { invoice: InvoiceDocument }>;
interface Receipt { hash: string; amount: bigint }

const KNOWN_VAULTS = "paid-vaults";
const knownVaults = (): string[] => {
  try { return JSON.parse(localStorage.getItem(KNOWN_VAULTS) ?? "[]"); } catch { return []; }
};
const remember = (vault: string) => {
  // Private windows may refuse. The payment still counts, and the warning just shows again next time.
  try { localStorage.setItem(KNOWN_VAULTS, JSON.stringify([...new Set([...knownVaults(), vault])])); } catch { /* fine */ }
};

const WALLETS = [
  { name: "Test wallet", note: "Free test money. Nothing to install.", busy: "Getting free test XLM", connect: createTestWallet },
  { name: "Albedo", note: "Opens in a window. Works on phones.", busy: "Waiting for Albedo", connect: connectAlbedo },
  { name: "Varial", note: "Browser extension, once called Freighter.", busy: "Waiting for Varial", connect: connectVarial },
];

export default function PayInvoice({ document, sample = false }: { document: unknown; sample?: boolean }) {
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);

  // Checks can finish out of order. Only the newest one may set the verdict, or a slow
  // check of a good invoice could overwrite "do not pay" on an altered one.
  const newest = useRef(0);
  const check = useCallback(async () => {
    const mine = ++newest.current;
    const result = await verify(document);
    if (mine === newest.current) setVerdict(result);
  }, [document]);
  useEffect(() => {
    setVerdict(null);
    void check();
    return () => { newest.current++; };
  }, [check]);

  if (!verdict) {
    return <Letter tone="wait" title="Checking the seal" text="Comparing this invoice with the merchant's key on Stellar." />;
  }
  if (verdict.state === "do-not-pay") {
    return (
      <Letter tone="stop" title="Do not pay" text={verdict.reason}>
        <p className={s.alone}>Contact the merchant using details you already had, not anything on this invoice.</p>
      </Letter>
    );
  }
  if (verdict.state === "unreachable") {
    return (
      <Letter tone="wait" title="Couldn't check this invoice" text="Stellar didn't answer. Don't pay until the check has finished.">
        <div className={s.alone}>
          {receipt && <p><strong>Your payment of {formatAmount(receipt.amount)} XLM went through.</strong> <Onchain hash={receipt.hash} /></p>}
          <button onClick={() => { setVerdict(null); void check(); }}>Check again</button>
        </div>
      </Letter>
    );
  }

  const { title, text, tone } = STATES[verdict.state];
  return (
    <Letter tone={tone} title={title} text={text}>
      <div className={s.body}>
        <Sheet verdict={verdict} />
        <div className={s.panel}>
          {receipt ? (
            <Done receipt={receipt} left={verdict.amount - verdict.paid} again={() => setReceipt(null)} />
          ) : verdict.state === "verified" ? (
            <Pay
              verdict={verdict}
              sample={sample}
              onPaid={async (paid) => {
                remember(verdict.invoice.vault);
                setReceipt(paid);
                await check();
              }}
            />
          ) : (
            <p className={s.nothing}>There&apos;s nothing to pay here.</p>
          )}
        </div>
      </div>
      <Proof verdict={verdict} />
    </Letter>
  );
}

const STATES: Record<Checked["state"], { title: string; text: string; tone: "ok" | "stop" }> = {
  verified: { title: "Verified", text: "Nothing has changed since it was signed.", tone: "ok" },
  paid: { title: "Paid", text: "This invoice is paid in full.", tone: "ok" },
  expired: { title: "Expired", text: "This invoice is genuine but too old to pay. Ask the merchant for a new one.", tone: "stop" },
  void: { title: "Cancelled", text: "The merchant cancelled this invoice. Don't pay it.", tone: "stop" },
};

// The answer to "is this safe to pay?" is the first and biggest thing, whatever else is on the page.
function Letter({ tone, title, text, children }: {
  tone: "ok" | "stop" | "wait"; title: string; text: string; children?: React.ReactNode;
}) {
  return (
    <div className={`payroom ${s.letter} ${children ? "" : s.short}`}>
      <section className={`${s.strip} ${s[tone]}`} role={tone === "stop" ? "alert" : "status"}>
        <div>
          <h1>{title}</h1>
          <p>{text}</p>
        </div>
        <Seal key={title} className={s.seal} broken={title === "Do not pay"} />
      </section>
      {children}
    </div>
  );
}

function Sheet({ verdict }: { verdict: Checked }) {
  const { details, amount, paid, expiresAt } = verdict;
  const part = paid > 0n && paid < amount;
  return (
    <article className={s.sheet} aria-label="Invoice">
      <p className={s.from}><b>{details.merchant.name}</b> is asking <b>{details.customer}</b> for</p>
      <p className={s.amount}>{formatAmount(part ? amount - paid : amount)} <small>XLM</small></p>
      {part && <p className={s.progress}>{formatAmount(paid)} of {formatAmount(amount)} XLM is already paid.</p>}
      <table>
        <tbody>
          {details.lines.map((line, i) => (
            <tr key={i}><td>{line.description}</td><td>{formatAmount(BigInt(line.amount))}</td></tr>
          ))}
        </tbody>
        {(details.lines.length > 1 || part) && <tfoot><tr className="total"><th scope="row">Total</th><td>{formatAmount(amount)} XLM</td></tr></tfoot>}
      </table>
      {details.note && <p className="note">{details.note}</p>}
      <p className={s.due}>Pay by {formatDate(expiresAt)}</p>
    </article>
  );
}

function Pay({ verdict, sample, onPaid }: { verdict: Checked; sample: boolean; onPaid: (receipt: Receipt) => Promise<void> }) {
  const left = verdict.amount - verdict.paid;
  const [part, setPart] = useState(sample);
  const [typed, setTyped] = useState(sample ? "1" : "");
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [ready, setReady] = useState<{ xdr: string; fee: bigint; amount: bigint } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [isNew, setIsNew] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const { merchant } = verdict.details;

  useEffect(() => setIsNew(!knownVaults().includes(verdict.invoice.vault)), [verdict.invoice.vault]);
  useEffect(() => { loadAlbedo().catch(() => { /* tried again on tap */ }); }, []);

  async function run(label: string, step: () => Promise<void>) {
    setBusy(label);
    setError("");
    try {
      await step();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Nothing was taken.");
    }
    setBusy("");
  }

  const sending = () => (part ? parseAmount(typed) : left);
  const choose = () =>
    run("", async () => {
      const amount = sending();
      if (amount === 0n) throw new Error("Enter an amount above zero.");
      if (amount > left) throw new Error(`Only ${formatAmount(left)} XLM is left to pay.`);
      setChoosing(true);
    });

  // Connect first, with nothing before it: phones only let a wallet window open straight from the tap.
  const connect = (label: string, open: () => Promise<Wallet>) =>
    run(label, async () => {
      const chosen = await open();
      setWallet(chosen);
      setBusy("Working out the fee");
      const amount = sending();
      setReady({ ...(await preparePayment(verdict.invoice, chosen.address, amount)), amount });
    });

  const pay = () =>
    run(`Approve the payment in ${wallet!.name}`, async () => {
      const { xdr, amount } = ready!;
      const signed = await wallet!.sign(xdr).finally(() => setReady(null));
      setBusy("Sending your payment");
      await onPaid({ hash: await submitCall(signed), amount });
    });

  const status = (
    <>
      {busy && <p className={s.busy} role="status">{busy}…</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );

  if (ready) {
    return (
      <section aria-label="Confirm your payment" data-later>
        <StepTitle key="confirm">Ready to send?</StepTitle>
        <p className={s.amount}>{formatAmount(ready.amount)} <small>XLM</small></p>
        <dl className={s.lines}>
          <div><dt>To</dt><dd>{merchant.name}</dd></div>
          <div><dt>From</dt><dd className={s.code}>{shorten(wallet!.address)}</dd></div>
          <div><dt>Fee, at most</dt><dd>{formatAmount(ready.fee)} XLM</dd></div>
        </dl>
        <button className={s.main} disabled={!!busy} onClick={pay}>Pay {formatAmount(ready.amount)} XLM</button>
        <button className={s.link} disabled={!!busy} onClick={() => setReady(null)}>Go back</button>
        {status}
      </section>
    );
  }
  if (choosing) {
    return (
      <section aria-label="Choose a wallet" data-later>
        <StepTitle key="wallet">Pay with</StepTitle>
        <p className={s.sending}>{formatAmount(sending())} XLM to {merchant.name}</p>
        <div className={s.wallets}>
          {WALLETS.map(({ name, note, busy: label, connect: open }) => (
            <button key={name} disabled={!!busy} onClick={() => connect(label, open)}><b>{name}</b><small>{note}</small></button>
          ))}
        </div>
        <button className={s.link} disabled={!!busy} onClick={() => { setChoosing(false); setError(""); }}>Go back</button>
        {status}
      </section>
    );
  }
  return (
    <section aria-label="Pay this invoice">
      {isNew && (
        <details className={s.first}>
          <summary>
            <b>New to {merchant.name}?</b>
            <span>Make sure it&apos;s really them. The seal shows nothing was changed, not who sent it.</span>
            <u>How to check</u>
          </summary>
          <ol>
            <li>Type <strong>{merchant.website}</strong> into your browser yourself.</li>
            <li>Find their Waxbill fingerprint on that site. It should match this one:<code>{verdict.fingerprint}</code></li>
            <li>Check the vault address too:<code>{verdict.invoice.vault}</code></li>
          </ol>
          <p>If they don&apos;t match, don&apos;t pay.</p>
        </details>
      )}
      {part && (
        <label className={s.typed}>
          Amount in XLM
          <input inputMode="decimal" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </label>
      )}
      {sample && <p className={s.hint}>Everyone shares this sample, so 1 XLM is plenty. It&apos;s test money.</p>}
      <button className={s.main} onClick={choose}>{part ? "Continue" : `Pay ${formatAmount(left)} XLM`}</button>
      {!sample && (
        <button className={s.link} onClick={() => { setPart(!part); setError(""); }}>{part ? "Pay all of it" : "Pay part of it"}</button>
      )}
      {status}
    </section>
  );
}

// Each step replaces the last one, so move the reader (and a screen reader) to its start.
function StepTitle({ children }: { children: string }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const letter = title.current?.closest(".payroom");
    title.current?.focus({ preventScroll: true });
    if (letter && letter.getBoundingClientRect().top < 0) letter.scrollIntoView({ block: "start" });
  }, []);
  return <h2 ref={title} tabIndex={-1}>{children}</h2>;
}

function Done({ receipt, left, again }: { receipt: Receipt; left: bigint; again: () => void }) {
  return (
    <section className={s.done} aria-label="Receipt" data-later>
      <StepTitle>Payment sent</StepTitle>
      <p className={s.amount}>{formatAmount(receipt.amount)} <small>XLM</small></p>
      <p>{left > 0n ? `${formatAmount(left)} XLM is left to pay.` : "Nothing is left to pay."}</p>
      <a className={s.onchain} href={explorer("tx", receipt.hash)} target="_blank" rel="noreferrer">See it on Stellar</a>
      {left > 0n && <button className={s.link} onClick={again}>Pay some more</button>}
    </section>
  );
}

const Onchain = ({ hash }: { hash: string }) => (
  <a href={explorer("tx", hash)} target="_blank" rel="noreferrer">See it on Stellar</a>
);

function Proof({ verdict: { invoice, address, fingerprint } }: { verdict: Checked }) {
  return (
    <details className={s.proof}>
      <summary>Addresses and proof</summary>
      <dl className="proof">
        <dt>Vault</dt>
        <dd><a href={explorer("contract", invoice.vault)} target="_blank" rel="noreferrer">{invoice.vault}</a></dd>
        <dt>Key fingerprint</dt><dd>{fingerprint}</dd>
        <dt>Invoice ID</dt><dd>{invoice.id}</dd>
        <dt>Invoice address</dt><dd>{address}</dd>
      </dl>
    </details>
  );
}
