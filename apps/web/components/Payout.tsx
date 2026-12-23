"use client";

import { useCallback, useEffect, useState } from "react";
import { submitCall, type Ready } from "@/lib/call";
import { explorer } from "@/lib/config";
import { formatAmount, parseAmount, shorten } from "@/lib/format";
import { approveWithPasskey, loadKit, readPasskey, type Passkey } from "@/lib/passkey";
import { checkRequest, prepareLarge, prepareSmall, readVault, type VaultState } from "@/lib/payout";
import MakePasskey from "./MakePasskey";
import { connectAlbedo, connectVarial, loadAlbedo, openOwnerKey, type Wallet } from "@/lib/wallet";

interface Request { to: string; amount: bigint; large: boolean; ready?: Ready }

export default function Payout({ business }: { business: string }) {
  const [vault, setVault] = useState<VaultState | null>(null);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [passkey, setPasskey] = useState<Passkey | null>(null);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [request, setRequest] = useState<Request | null>(null);
  const [sent, setSent] = useState<{ hash: string; amount: bigint } | null>(null);
  const [busy, setBusy] = useState("Reading the vault");
  const [error, setError] = useState("");

  async function run(label: string, step: () => Promise<void>) {
    setBusy(label);
    setError("");
    try {
      await step();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Nothing was sent.");
    }
    setBusy("");
  }

  const load = useCallback(async () => {
    const state = await readVault().catch(() => { throw new Error("Couldn't read the vault from Stellar."); });
    if (state.owner.startsWith("C")) setPasskey(await readPasskey(state.owner));
    setVault(state);
    return state;
  }, []);
  useEffect(() => {
    void run("Reading the vault", async () => { await load(); });
    void Promise.allSettled([loadAlbedo(), loadKit()]); // tried again on tap
  }, [load]);

  const connect = (how: () => Promise<Wallet>) =>
    run("Waiting for the owner's key", async () => {
      const found = await how();
      if (found.address !== vault!.owner) throw new Error(`That's ${shorten(found.address)}. This vault's owner is ${shorten(vault!.owner)}.`);
      setWallet(found);
    });

  const review = () =>
    run("Checking the payout", async () => {
      setSent(null);
      const units = parseAmount(amount);
      const address = to.trim();
      const fresh = await load(); // the limit and nonce may have changed since the page opened
      await checkRequest(fresh, address, units);
      const large = units > fresh.smallLeft;
      setRequest({ to: address, amount: units, large, ready: large ? undefined : await prepareSmall(fresh, address, units) });
    });

  const sign = (file: File) =>
    run("Signing on this device", async () => {
      const ready = await prepareLarge(vault!, request!.to, request!.amount, await file.text());
      setRequest({ ...request!, ready });
    });

  const send = () =>
    run(passkey ? "Waiting for your passkey" : `Approve the payout in ${wallet!.name}`, async () => {
      const { ready, amount: units } = request!;
      const sending = () => setBusy("Sending the payout");
      let hash: string;
      if (passkey) {
        hash = await approveWithPasskey(ready!.xdr, ready!.ledger, passkey, sending).finally(() => setRequest(null));
      } else {
        const signed = await wallet!.sign(ready!.xdr).finally(() => setRequest(null));
        sending();
        hash = await submitCall(signed);
      }
      setSent({ hash, amount: units });
      setTo("");
      setAmount("");
      setBusy("Reading the vault");
      await load();
    });

  return (
    <>
      {sent && (
        <p className="receipt" role="status">
          Sent {formatAmount(sent.amount)} XLM. <a href={explorer("tx", sent.hash)} target="_blank" rel="noreferrer">See it on Stellar</a>
        </p>
      )}
      {vault && (
        <dl className="totals">
          <div><dt>In the vault</dt><dd>{formatAmount(vault.balance)} XLM</dd></div>
          <div><dt>Small payouts left today</dt><dd>{formatAmount(vault.smallLeft)} XLM</dd></div>
        </dl>
      )}
      <section className="pay">
        {!vault ? !busy && <button onClick={() => run("Reading the vault", async () => { await load(); })}>Try again</button>
        : !wallet && !passkey ? (
          <>
            <h2>Open the owner&apos;s key</h2>
            <p>Every payout needs the vault&apos;s owner to approve it. Owner: {shorten(vault.owner)}</p>
            <label>
              Owner key file
              <input type="file" disabled={!!busy} onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void connect(async () => openOwnerKey(await file.text()));
              }} />
            </label>
            <p>The key stays in this tab. It isn&apos;t sent to us, and it&apos;s gone when you close the page.</p>
            <p>Or use a wallet that holds the owner&apos;s key:</p>
            <div className="choices">
              <button className="quiet" disabled={!!busy} onClick={() => connect(connectAlbedo)}>Albedo<small>Works on phones</small></button>
              <button className="quiet" disabled={!!busy} onClick={() => connect(connectVarial)}>Varial<small>Was Freighter</small></button>
            </div>
          </>
        ) : request ? (
          <>
            <h2>Send {formatAmount(request.amount)} XLM</h2>
            <dl className="proof"><dt>To</dt><dd>{request.to}</dd></dl>
            {request.large && !request.ready && (
              <>
                <p>
                  This is a large payout, so your approval isn&apos;t enough. It also needs a signature from the payout key.
                  Check the amount and address first.
                </p>
                <label>
                  Payout key file
                  <input type="file" disabled={!!busy} onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void sign(file);
                  }} />
                </label>
                <p>It signs this one payout on your device. The key isn&apos;t sent to us or kept.</p>
              </>
            )}
            {request.ready && (
              <p>
                {request.large ? "Signed with the payout key. Now it needs your approval." : "This is a small payout, so it only needs your approval."}
                {" "}{passkey
                  ? "The network fee is paid for you."
                  : `The network fee is up to ${formatAmount(request.ready.fee)} XLM, paid by the owner.`}
              </p>
            )}
            <div className="choices">
              {request.ready && <button disabled={!!busy} onClick={send}>Approve and send</button>}
              <button className="quiet" disabled={!!busy} onClick={() => { setRequest(null); setError(""); }}>Go back</button>
            </div>
          </>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void review(); }}>
            <h2>New payout</h2>
            <label>
              Send to
              <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="G…" autoComplete="off" spellCheck={false} required />
            </label>
            <label>
              Amount in XLM
              <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            </label>
            <p>Up to {formatAmount(vault.smallLeft)} XLM needs only your approval. Anything more also needs the payout key.</p>
            <button disabled={!!busy}>Review</button>
          </form>
        )}
        {busy && <p role="status">{busy}…</p>}
        {error && <p className="error" role="alert">{error}</p>}
      </section>
      {vault && !passkey && <MakePasskey business={business} />}
    </>
  );
}
