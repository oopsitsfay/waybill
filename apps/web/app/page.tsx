import Link from "next/link";
import { explorer, REPO, VAULT } from "@/lib/config";
import s from "./home.module.css";

// The two transactions from the first run on testnet. See the README.
const REJECTED = "d45af7daedd69c7b99921d14fcc4a34bebc34c3023591c9a2892d6243767e2b7";
const PAID = "138fb2a01a330042afaccd2ae58363b687cb222a47d020761897f8116dbda695";
const shortHash = (hash: string) => `${hash.slice(0, 8)}…${hash.slice(-8)}`;

const VERIFIED = "The signature matches this vault's key. Nothing on the invoice has been changed.";

// Say only what works today. Anything else belongs under "Next".
export default function Home() {
  const token = process.env.DEMO_PAY_TOKEN;
  const sample = token && `/pay/${encodeURIComponent(token)}`;
  return (
    <div className="home">
      <section className={`${s.wide} ${s.opening}`}>
        <a className={s.live} href={explorer("contract", VAULT)}><b>LIVE</b>Vault on Stellar testnet ›</a>
        <h1>An invoicing and payments app on Stellar</h1>
        <p className={s.lead}>
          Every invoice gets its own Stellar address and is signed by the merchant with a post-quantum signature
          (ML-DSA). The contract checks that signature before it takes a payment, so an altered invoice is rejected.
        </p>
        {sample && (
          <div className={s.buttons}><Link className={`${s.button} ${s.green}`} href={sample}>Open a sample invoice</Link></div>
        )}
      </section>

      <section className={s.rail} aria-label="Who does what" tabIndex={0}>
        <div className={s.cards}>
          <article className={s.card}>
            <div className={s.mock}>
              <p>New invoice</p>
              <div><span>Amount</span><b>50 XLM</b></div>
              <div><span>Address</span><b className={s.mono}>WBOU5L…AFVCA</b></div>
              <div><span>Signed with</span><b className={s.mint}>ML-DSA-65</b></div>
            </div>
            <div>
              <h2>Merchant</h2>
              <p>Creates the invoice and signs it with ML-DSA.</p>
              <Link className={`${s.button} ${s.white}`} href="/login">Merchant sign in</Link>
            </div>
          </article>
          <article className={s.card}>
            <div className={s.seen}>
              <div className={s.good}><strong>Verified</strong><p>{VERIFIED}</p></div>
              <div className={s.sum}><span>Total</span><b>50 XLM</b></div>
            </div>
            <div>
              <h2>Payer</h2>
              <p>Opens the pay page and approves the payment.</p>
              <div className={s.buttons}>
                {sample && <Link className={`${s.button} ${s.white}`} href={sample}>Open a sample invoice</Link>}
                <Link className={`${s.button} ${sample ? s.outline : s.white}`} href="/check">Check an invoice</Link>
              </div>
            </div>
          </article>
          <article className={s.card}>
            <div className={s.checks}>
              <p>pay_invoice</p>
              {["expiry", "W address", "token", "not void", "signature"].map((name) => (
                <p key={name}>{name} <span className={s.mint}>ok</span></p>
              ))}
              <p>50 XLM to the vault</p>
            </div>
            <div>
              <h2>Vault contract</h2>
              <p>Checks the signature, then takes the payment.</p>
              <a className={`${s.button} ${s.white}`} href={explorer("contract", VAULT)}>See it on Stellar</a>
            </div>
          </article>
        </div>
      </section>

      <section className={s.row}>
        <h2>Two problems when you collect from many people</h2>
        <div className={s.pair}>
          <div className={s.problem}>
            <h3>Who paid for what?</h3>
            <p className={s.soft}>Fifty people pay into one account. Now someone has to match every payment to an invoice.</p>
            <p>With Waxbill, every invoice gets its own Stellar address, so each payment says which invoice it is for.</p>
          </div>
          <div className={s.problem}>
            <h3>Has this invoice been changed?</h3>
            <p className={s.soft}>Someone edits the amount or the payment details, and the customer can&apos;t tell.</p>
            <p>
              With Waxbill, the merchant signs each invoice. Change it and the pay page says &quot;Do not pay&quot;, and
              the contract rejects the payment.
            </p>
          </div>
        </div>
      </section>

      <section className={s.row}>
        <h2>What is Waxbill?</h2>
        <div>
          <p className={s.about}>
            Waxbill is an invoicing and payments app for a merchant or payroll service that collects from many payers.
            All the money lands in one vault, controlled by a contract on Stellar.
          </p>
          <More title="An address for every invoice">
            A muxed contract address (W…) is a contract address with a 64-bit ID packed inside. The ID is the invoice
            ID, so each payment says which invoice it is for.
          </More>
          <More title="A post-quantum signature">
            ML-DSA-65 is a signature standard (NIST FIPS 204) built to resist quantum computers. It signs the invoices.
            Stellar&apos;s own network signatures are still Ed25519.
          </More>
          <More title="Checked in the payer's browser">
            The pay page compares the invoice with the vault on Stellar itself, so it doesn&apos;t rely on our server
            being honest. The contract then checks everything again before the money moves.
          </More>
          <More title="Private details stay offchain">
            Payments are public. Names and line items stay in the database, and only a salted hash goes onchain.
          </More>
          <More title="What the signature can't tell you">
            A signature proves a key, not a business. A scammer can make their own vault. The merchant publishes their
            vault address and key fingerprint on their own website, and the pay page warns when a vault is new to the
            payer.
          </More>
        </div>
      </section>

      <section className={s.row}>
        <div>
          <h2>Change the invoice</h2>
          <p>Edit the amount after the merchant has signed, and see what the payer sees.</p>
        </div>
        <div className={s.try}>
          <div role="status">
            <div className={s.good}><strong>Verified</strong><p>{VERIFIED}</p></div>
            <div className={s.bad}>
              <strong>Do not pay</strong>
              <p>This invoice was changed after the merchant signed it, or the merchant never signed it.</p>
            </div>
          </div>
          <div className={s.controls}>
            <p className={s.total}>
              <span>Total</span>
              <span><span className={s.before}>50 XLM</span><span className={s.after}>500 XLM</span></span>
            </p>
            <label><input type="checkbox" autoComplete="off" />Change it to 500 XLM</label>
            <small>This is an illustration. The real pay page checks the invoice against the vault on Stellar.</small>
          </div>
        </div>
      </section>

      <section className={s.row}>
        <div>
          <h2>It happened on Stellar</h2>
          <p>On 22 December 2026 we sent the same 50 XLM invoice twice on testnet: first an altered copy, then the real one.</p>
        </div>
        <div className={s.pair}>
          <a className={s.proof} href={explorer("tx", REJECTED)}>
            <span className={s.rejected}>Rejected</span>
            <span>The altered copy</span>
            <span className={s.hash}>{shortHash(REJECTED)}</span>
          </a>
          <a className={s.proof} href={explorer("tx", PAID)}>
            <span className={s.paid}>Paid</span>
            <span>The real invoice, 5 seconds later</span>
            <span className={s.hash}>{shortHash(PAID)}</span>
          </a>
        </div>
      </section>

      <section className={s.row}>
        <h2>How it works</h2>
        <ol className={s.steps}>
          <li>The merchant fills in an amount, expiry and private details.</li>
          <li>The app picks a random 64-bit invoice ID and builds the W address from it.</li>
          <li>The merchant&apos;s invoice key signs the network, vault address and invoice together.</li>
          <li>The payer opens the pay page, which checks the signature and shows the result.</li>
          <li>The payer approves in their wallet. The contract checks everything again, then moves the money.</li>
        </ol>
      </section>

      <section className={s.row}>
        <h2>What works today, and what&apos;s next</h2>
        <div className={s.pair}>
          <div>
            <h3 className={s.listTitle}>Works on testnet</h3>
            <ul className={s.list}>
              <li>Vault contract</li>
              <li>Invoice signing</li>
              <li>Merchant dashboard</li>
              <li>Pay page, full or part payment</li>
              <li>Check an invoice file</li>
              <li>Automatic status on the dashboard: paid, part-paid or overpaid</li>
              <li>
                Payouts. Small ones need the merchant&apos;s own approval. Large ones also need a post-quantum signature.
              </li>
              <li>Approving payouts with a fingerprint or face, using a passkey</li>
              <li>
                An AI assistant that finds late payers, drafts invoices and reminders, and explains a rejected invoice. It
                holds no keys, so it can&apos;t move money.
              </li>
            </ul>
          </div>
          <div>
            <h3 className={s.listTitle}>Next</h3>
            <ul className={`${s.list} ${s.next}`}>
              <li>Cancelling an invoice from the dashboard</li>
            </ul>
          </div>
        </div>
      </section>

      <section className={`${s.row} ${s.last}`}>
        <h2>The technology</h2>
        <dl className={s.tech}>
          <div><dt>Stellar and Soroban</dt><dd>Holds the money and enforces the rules.</dd></div>
          <div><dt>Protocol 30</dt><dd>Adds W addresses and ML-DSA checks.</dd></div>
          <div><dt>Muxed contract address</dt><dd>One address for each invoice.</dd></div>
          <div><dt>ML-DSA-65</dt><dd>Signs invoices and large payouts.</dd></div>
          <div><dt>XLM</dt><dd>What people pay with on testnet today.</dd></div>
        </dl>
      </section>

      <section className={s.dark}>
        <div className={`${s.wide} ${s.closing}`}>
          <h2>Got an invoice? Check it before you pay.</h2>
          <p>The file stays on your device.</p>
          <div className={s.buttons}>
            <Link className={`${s.button} ${s.white}`} href="/check">Check an invoice</Link>
            <a className={`${s.button} ${s.outline}`} href={REPO}>Read the code</a>
          </div>
        </div>
      </section>

      <footer className={`${s.wide} ${s.footer}`}>
        <p>Waxbill is not audited. Don&apos;t put real money in it.</p>
        <p>Built on Stellar Protocol 30.</p>
      </footer>
    </div>
  );
}

function More({ title, children }: { title: string; children: React.ReactNode }) {
  return <details className={s.more}><summary>{title}</summary><p>{children}</p></details>;
}
