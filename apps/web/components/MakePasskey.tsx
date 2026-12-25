"use client";

import { useEffect, useState } from "react";
import CopyLink from "./CopyLink";
import { createPasskey, loadKit, passkeyProblem } from "@/lib/passkey";

// A vault's owner can't be changed, so this makes the owner for a new vault.
export default function MakePasskey({ business }: { business: string }) {
  const [account, setAccount] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    loadKit().catch(() => { /* tried again on tap */ });
    void passkeyProblem().then(setProblem);
  }, []);

  async function make() {
    setBusy(true);
    setError("");
    try { setAccount(await createPasskey(business)); } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong."); }
    setBusy(false);
  }

  return (
    <section className="pay" id="passkey">
      <h2>Use your fingerprint or face</h2>
      {account ? (
        <>
          <p role="status">Your passkey works. This is its address on Stellar:</p>
          <dl className="proof"><dt>Address</dt><dd>{account}</dd></dl>
          <p><CopyLink url={account} label="Copy address" /></p>
          <p>It needs a new vault, because a vault&apos;s owner can&apos;t be changed. Give this address to whoever sets up the vault.</p>
        </>
      ) : (
        <>
          <p>Approve payouts with a passkey instead of a key file. Large payouts will still need the payout key.</p>
          {problem && <p className="caution">{problem}</p>}
          <button disabled={busy} onClick={make}>Make a passkey</button>
          {busy && <p role="status">Follow the steps on your device. This can take a minute…</p>}
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
