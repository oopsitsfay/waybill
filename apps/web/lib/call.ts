// Sends one contract call from the user's wallet. Used to pay invoices and to pay out.
import { Account, BASE_FEE, Contract, TransactionBuilder, rpc, type Transaction, type xdr } from "@stellar/stellar-sdk";
import { PASSPHRASE } from "./config";
import { NOBODY, server } from "./verify";

export interface Ready { xdr: string; fee: bigint; ledger: number }

// Tries the call on the network and works out the fee. Moves nothing.
export async function prepareCall(
  source: string, contract: string, name: string, args: xdr.ScVal[], explain: (error: string) => string,
): Promise<Ready> {
  // A passkey account can't start a transaction. The relayer does, so any source will do here.
  const account = source.startsWith("C") ? new Account(NOBODY, "0") : await server.getAccount(source).catch(() => {
    throw new Error("Your wallet's account isn't on testnet yet. Add free test XLM to it first.");
  });
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contract).call(name, ...args))
    .setTimeout(300)
    .build();
  const simulation = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(simulation)) throw new Error(explain(simulation.error));
  if (BigInt(simulation.minResourceFee) > 4_000_000_000n) {
    throw new Error("Testnet's fees are too high for a wallet payment right now. Try again later.");
  }
  const prepared = rpc.assembleTransaction(tx, simulation).build();
  return { xdr: prepared.toXDR(), fee: BigInt(prepared.fee), ledger: simulation.latestLedger };
}

export async function submitCall(signedXdr: string): Promise<string> {
  const tx = TransactionBuilder.fromXDR(signedXdr, PASSPHRASE) as Transaction;
  const sent = await server.sendTransaction(tx);
  if (sent.status === "TRY_AGAIN_LATER") throw new Error("The network is busy. Nothing was taken. Try again.");
  if (sent.status === "ERROR") throw new Error("The network refused this payment. Nothing was taken.");
  const result = await server.pollTransaction(sent.hash, { attempts: 40 });
  if (result.status === "FAILED") throw new Error("The payment failed. Only the network fee was taken.");
  if (result.status !== "SUCCESS") {
    throw new Error("The network hasn't confirmed this yet. Reload the page before you pay again.");
  }
  return sent.hash;
}
