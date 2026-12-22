"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { submitCall } from "@/lib/call";
import { explorer } from "@/lib/config";
import type { InvoiceDocument } from "@/lib/document";
import { formatAmount, formatDate, parseAmount, shorten } from "@/lib/format";
import { preparePayment } from "@/lib/pay";
import { verify, type Verdict } from "@/lib/verify";
import { connectAlbedo, connectVarial, createTestWallet, loadAlbedo, type Wallet } from "@/lib/wallet";

type Checked = Extract<Verdict, { invoice: InvoiceDocument }>;

const KNOWN_VAULTS = "paid-vaults";
const knownVaults = (): string[] => {
  try { return JSON.parse(localStorage.getItem(KNOWN_VAULTS) ?? "[]"); } catch { return []; }
};

export default function PayInvoice({ document, sample = false }: { document: unknown; sample?: boolean }) {
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);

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

  if (!verdict) return <Banner tone="wait" title="Checking this invoice" text="Comparing it with the merchant's key on Stellar." />;
  if (verdict.state === "do-not-pay") {
    return (
      <Banner tone="stop" title="Do not pay" text={verdict.reason}>
        <p>Contact the merchant using details you already had, not anything on this invoice.</p>
      </Banner>
    );
  }
  if (verdict.state === "unreachable") {
    return (
      <Banner tone="wait" title="Couldn't check this invoice" text="Stellar didn't answer. Don't pay until the check has finished.">
        <button onClick={() => { setVerdict(null); void check(); }}>Check again</button>
      </Banner>
    );
  }

  return (
    <>
      <Status verdict={verdict} />
      {receipt && (
        <p className="receipt" role="status">
          Payment sent. <a href={explorer("tx", receipt)} target="_blank" rel="noreferrer">See it on Stellar</a>
        </p>
      )}
      <Sheet verdict={verdict} />
      {verdict.state === "verified" && (
        <PayForm
          key={verdict.paid.toString()}
          verdict={verdict}
          sample={sample}
          onPaid={async (hash) => {
            localStorage.setItem(KNOWN_VAULTS, JSON.stringify([...new Set([...knownVaults(), verdict.invoice.vault])]));
            setReceipt(hash);
            await check();
          }}
        />
      )}
    </>
  );
}

function Banner({ tone, title, text, children }: {
  tone: "ok" | "stop" | "wait"; title: string; text: string; children?: React.ReactNode;
}) {
  return (
    <section className={`banner ${tone}`} role={tone === "stop" ? "alert" : "status"}>
      <h1>{title}</h1>
      <p>{text}</p>
      {children}
    </section>
  );
}

function Status({ verdict }: { verdict: Checked }) {
  switch (verdict.state) {
    case "verified":
      return <Banner tone="ok" title="Verified" text="The signature matches this vault's key. Nothing on the invoice has been changed." />;
    case "paid":
      return <Banner tone="ok" title="Paid" text="This invoice is paid in full. There's nothing left to pay." />;
    case "expired":
      return <Banner tone="stop" title="Expired" text="This invoice is genuine but too old to pay. Ask the merchant for a new one." />;
    case "void":
      return <Banner tone="stop" title="Cancelled" text="The merchant cancelled this invoice. Don't pay it." />;
  }
}

function Sheet({ verdict }: { verdict: Checked }) {
  const { details, amount, paid, expiresAt, invoice } = verdict;
  const [isNew, setIsNew] = useState(false);
  useEffect(() => setIsNew(!knownVaults().includes(invoice.vault)), [invoice.vault, paid]);

  return (
    <article className="sheet">
      <header>
        <div>
          <p className="label">From</p>
          <p className="name">{details.merchant.name}</p>
        </div>
        <div className="right">
          <p className="label">To</p>
          <p className="name">{details.customer}</p>
        </div>
      </header>
      <table>
        <tbody>
          {details.lines.map((line, i) => (
            <tr key={i}><td>{line.description}</td><td>{formatAmount(BigInt(line.amount))}</td></tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="total"><th scope="row">Total</th><td>{formatAmount(amount)} XLM</td></tr>
          {paid > 0n && paid < amount && (
            <>
              <tr><th scope="row">Already paid</th><td>{formatAmount(paid)} XLM</td></tr>
              <tr className="total"><th scope="row">Left to pay</th><td>{formatAmount(amount - paid)} XLM</td></tr>
            </>
          )}
        </tfoot>
      </table>
      {details.note && <p className="note">{details.note}</p>}
      <p>Pay by {formatDate(expiresAt)}</p>

      {isNew && verdict.state === "verified" && (
        <div className="caution">
          <strong>You haven&apos;t paid this vault from this browser before.</strong> The check proves which key signed
          the invoice, not who owns it. Type {details.merchant.website} into your browser yourself, and check that the
          vault and key below are listed there.
        </div>
      )}
      <dl className="proof">
        <dt>Vault</dt>
        <dd><a href={explorer("contract", invoice.vault)} target="_blank" rel="noreferrer">{invoice.vault}</a></dd>
        <dt>Key fingerprint</dt><dd>{verdict.fingerprint}</dd>
        <dt>Invoice ID</dt><dd>{invoice.id}</dd>
        <dt>Invoice address</dt><dd>{verdict.address}</dd>
      </dl>
    </article>
  );
}

function PayForm({ verdict, sample, onPaid }: { verdict: Checked; sample: boolean; onPaid: (hash: string) => Promise<void> }) {
  const left = verdict.amount - verdict.paid;
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [amount, setAmount] = useState(formatAmount(left).replaceAll(",", ""));
  const [ready, setReady] = useState<{ xdr: string; fee: bigint; amount: bigint } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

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

  useEffect(() => { loadAlbedo().catch(() => { /* tried again on tap */ }); }, []);

  const connect = (how: () => Promise<Wallet>, label = "Waiting for your wallet") => run(label, async () => setWallet(await how()));

  const review = () =>
    run("Working out the fee", async () => {
      const units = parseAmount(amount);
      if (units === 0n) throw new Error("Enter an amount above zero.");
      if (units > left) throw new Error(`Only ${formatAmount(left)} XLM is left to pay.`);
      setReady({ ...(await preparePayment(verdict.invoice, wallet!.address, units)), amount: units });
    });

  const pay = () =>
    run(`Approve the payment in ${wallet!.name}`, async () => {
      const signed = await wallet!.sign(ready!.xdr).finally(() => setReady(null));
      setBusy("Sending your payment");
      await onPaid(await submitCall(signed));
    });

  return (
    <section className="pay">
      {!wallet ? (
        <>
          <h2>Pay with a wallet</h2>
          {sample && <p>This sample is shared by everyone. Please leave it unpaid, so the next visitor can see it too.</p>}
          <div className="choices">
            {!sample && (
              <button disabled={!!busy} onClick={() => connect(createTestWallet, "Getting free test XLM")}>
                Test wallet<small>Free, nothing to install</small>
              </button>
            )}
            <button disabled={!!busy} onClick={() => connect(connectAlbedo)}>Albedo<small>Works on phones</small></button>
            <button disabled={!!busy} onClick={() => connect(connectVarial)}>Varial<small>Was Freighter</small></button>
          </div>
        </>
      ) : ready ? (
        <>
          <h2>Pay {formatAmount(ready.amount)} XLM</h2>
          <p>The network fee is up to {formatAmount(ready.fee)} XLM on top.</p>
          <div className="choices">
            <button disabled={!!busy} onClick={pay}>Pay {formatAmount(ready.amount)} XLM</button>
            <button className="quiet" disabled={!!busy} onClick={() => setReady(null)}>Change amount</button>
          </div>
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void review(); }}>
          <h2>Pay from {shorten(wallet.address)}</h2>
          <label>
            Amount in XLM
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <p>You can pay all of it or part of it.</p>
          <button disabled={!!busy}>See the fee</button>
        </form>
      )}
      {busy && <p role="status">{busy}…</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
