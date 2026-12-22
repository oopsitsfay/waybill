import { formatDate } from "@/lib/format";
import { getSyncState } from "@/lib/payments";

const date = (d: Date) => formatDate(BigInt(Math.floor(d.getTime() / 1000)));

// Says so when the payment status might be out of date or incomplete.
export default async function SyncNotice() {
  const state = await getSyncState();
  return (
    <>
      {(!state || state.behind) && (
        <p className="caution" role="status">
          Still checking Stellar for payments, so some may be missing.
          {state?.synced_at ? ` Last finished ${date(state.synced_at)}.` : ""}
        </p>
      )}
      {state?.gap_since && (
        <p className="caution">
          Some payments after {date(state.gap_since)} may be missing, because Stellar deleted its record before we read it.
          Check the vault on Stellar.
        </p>
      )}
    </>
  );
}
