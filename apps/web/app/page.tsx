import Image from "next/image";
import Link from "next/link";
import Dots from "@/components/Dots";
import SealDemo from "@/components/SealDemo";
import { explorer, REPO, VAULT, XLM } from "@/lib/config";
import assistant from "./shots/assistant.webp";
import dashboard from "./shots/dashboard.webp";
import pay from "./shots/pay.webp";
import payouts from "./shots/payouts.webp";
import s from "./home.module.css";

// The two transactions from the first run on testnet. See the README.
const REJECTED = "d45af7daedd69c7b99921d14fcc4a34bebc34c3023591c9a2892d6243767e2b7";
const PAID = "138fb2a01a330042afaccd2ae58363b687cb222a47d020761897f8116dbda695";
const file = (path: string) => `${REPO}/blob/HEAD/${path}`;

const MERCHANT = [
  { image: dashboard, alt: "The dashboard, with invoices marked paid, part paid and not paid", title: "See who paid", text: "Every invoice has its own address, so each payment finds its own invoice. Paid, part paid and overpaid show by themselves." },
  { image: assistant, alt: "The assistant, with a drafted invoice waiting for approval", title: "Hand off the chasing", text: "The assistant finds late payers and drafts invoices and reminders. It holds no keys. You sign and send." },
  { image: payouts, alt: "The payouts page, showing the vault's money and what's left of today's limit", title: "Take the money out", text: "Small payouts need your fingerprint or face. Large ones also need a second, post-quantum key that never touches our server." },
];

// Say only what works today. Anything else belongs under "Next".
export default function Home() {
  const token = process.env.DEMO_PAY_TOKEN;
  const sample = token ? `/pay/${encodeURIComponent(token)}` : "/check";
  return (
    <div className="home">
      <section className={s.hero}>
        <Dots src="/bird.webp" ratio={728 / 623} className={s.bird} alt="A waxbill, a small bird, carrying a letter closed with a wax seal" />
        <h1>Waxbill</h1>
        <p className={s.tag}>Every Invoice, Signed and Sealed</p>
        <p className={s.what}>An invoicing and payments app on Stellar. If anyone changes the invoice, the payment is rejected.</p>
        <div className={s.pills}>
          <a className={s.white} href="#try">Seal one, then try to cheat</a>
          <Link className={s.night} href={sample}>{token ? "Pay a sample invoice" : "Check an invoice"}</Link>
        </div>
        <a className={s.under} href="#judges">Judging? Start here</a>
        <p className={s.small}><a href={explorer("contract", VAULT)}>Live on Stellar testnet</a></p>
      </section>

      <section className={s.paper} id="try">
        <div className={s.head}>
          <h2>Seal an invoice, then try to cheat</h2>
          <p>Write one and sign it. Then change it the way a scammer would.</p>
        </div>
        <SealDemo vault={VAULT} token={XLM} />
      </section>

      <section className={s.blue}>
        <div className={s.split}>
          <div>
            <h2>Got an invoice? Know before you pay</h2>
            <p>
              Open the link and your own browser checks the invoice against Stellar, not against us. Green means it&apos;s
              exactly what the merchant signed. Red means don&apos;t pay.
            </p>
            {token && <p>Try it with the free test wallet. There&apos;s nothing to install, and your payment shows up on Stellar.</p>}
            <div className={s.pills}>
              {token && <Link className={s.white} href={sample}>Pay a sample invoice</Link>}
              <Link className={token ? s.night : s.white} href="/check">Check an invoice file</Link>
            </div>
          </div>
          <Shot image={pay} alt="The pay page saying Verified above an invoice" />
        </div>
      </section>

      <section className={s.paper}>
        <div className={s.head}>
          <h2>Sending invoices? Stop matching payments by hand</h2>
          <p>These are the merchant&apos;s own pages, shown with sample customers.</p>
        </div>
        <div className={s.shots} tabIndex={0} role="group" aria-label="Merchant pages">
          {MERCHANT.map(({ image, alt, title, text }) => (
            <article key={title}>
              <Shot image={image} alt={alt} />
              <h3>{title}</h3>
              <p>{text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className={s.proof} aria-labelledby="proof">
        <h2 id="proof">We tried to cheat on Stellar itself</h2>
        <p>The same 50 XLM invoice, sent twice on 22 December 2026. First an altered copy, then the real one.</p>
        <div className={s.pair}>
          <a href={explorer("tx", REJECTED)}><strong>Rejected</strong><span>The altered copy. No money moved.</span><u>See it on Stellar</u></a>
          <a href={explorer("tx", PAID)}><strong>Paid</strong><span>The real invoice, five seconds later.</span><u>See it on Stellar</u></a>
        </div>
      </section>

      <section className={s.paper} id="judges">
        <div className={s.head}>
          <h2>Judging? See it all in three minutes</h2>
          <p>No password or wallet needed.</p>
        </div>
        <ol className={s.tour}>
          <li><h3>Break a seal</h3><p>Sign an invoice in your browser and change it. The signature check is real.</p><a href="#try">Go to the demo</a></li>
          {token && <li><h3>Pay an invoice</h3><p>Choose the test wallet, pay 1 XLM, and open the payment on Stellar.</p><Link href={sample}>Open the sample invoice</Link></li>}
          <li><h3>See the refusal</h3><p>The contract turned the altered copy away onchain, not only on our page.</p><a href={explorer("tx", REJECTED)}>Open the rejected payment</a></li>
          <li><h3>Read the contract</h3><p>One short Rust file checks the signature, takes payments and guards payouts.</p><a href={file("contracts/vault/src/lib.rs")}>Open lib.rs</a></li>
        </ol>

        <div className={s.hood}>
          <h2>What Protocol 30 makes possible</h2>
          <div>
            <More title="An address for every invoice">
              A muxed contract address (W…) is the vault&apos;s address with a 64-bit ID packed inside. The ID is the invoice
              ID, so thousands of invoices share one vault and every payment still says which one it is for.
            </More>
            <More title="A post-quantum signature, checked by the contract">
              ML-DSA-65 is a signature standard (NIST FIPS 204) built to resist quantum computers. The contract checks it
              inside <code>pay_invoice</code>, before any money moves. It covers the network, the vault, the amount, the
              expiry and a hash of the details. Stellar&apos;s own network signatures are still Ed25519.
            </More>
            <More title="A pay page that doesn't trust our server">
              The payer&apos;s browser reads the merchant&apos;s key from the vault on Stellar and checks the signature itself. If it
              can&apos;t finish, it never says Verified. <a href={file("apps/web/lib/verify.ts")}>Read verify.ts</a>
            </More>
            <More title="Two keys, and a daily limit">
              The invoice key signs every day on a server. The payout key stays with the merchant. Small payouts need the
              owner&apos;s passkey and stop at a daily limit. Anything larger needs both.
            </More>
            <More title="An assistant that can't move money">
              It runs on Qwen, an open model. It has six tools, and none of them signs, pays, cancels or sends. Text inside
              an invoice is treated as data, never as an instruction.
            </More>
            <More title="Private details stay offchain">
              Payments are public. Names and line items stay in the database, and only a salted hash goes onchain.
            </More>
            <More title="What a signature can't tell you">
              A signature proves a key, not a business. A scammer can make their own vault. Merchants publish their vault
              address and key fingerprint on their own site, and the pay page warns when a vault is new to the payer.
            </More>
          </div>
        </div>

        <div className={s.hood}>
          <h2>Where it stands</h2>
          <div className={s.lists}>
            <div>
              <h3>Works on testnet</h3>
              <ul>
                <li>The vault contract and invoice signing</li>
                <li>Pay page, for full or part payments</li>
                <li>Checking an invoice file</li>
                <li>Dashboard that marks invoices paid by itself</li>
                <li>Small and large payouts, with a passkey</li>
                <li>AI assistant that holds no keys</li>
              </ul>
            </div>
            <div>
              <h3>Next</h3>
              <ul><li>Cancelling an invoice from the dashboard</li></ul>
              <h3>Not yet</h3>
              <ul><li>It hasn&apos;t been audited. Don&apos;t put real money in it.</li></ul>
            </div>
          </div>
        </div>
      </section>

      <section className={`${s.blue} ${s.end}`}>
        <h2>Check the Seal Before You Pay</h2>
        <div className={s.pills}>
          <Link className={s.white} href="/check">Check an invoice</Link>
          <a className={s.night} href={REPO}>Read the code</a>
        </div>
        <Link className={s.under} href="/login">Merchant sign in</Link>
        <p className={s.small}>Waxbill runs on Stellar testnet and is not audited.</p>
      </section>
    </div>
  );
}

function Shot({ image, alt }: { image: React.ComponentProps<typeof Image>["src"]; alt: string }) {
  return <div className={s.phone}><Image src={image} alt={alt} sizes="(max-width: 52rem) 80vw, 370px" /></div>;
}

function More({ title, children }: { title: string; children: React.ReactNode }) {
  return <details className={s.more}><summary>{title}</summary><p>{children}</p></details>;
}
