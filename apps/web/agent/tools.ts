import "server-only";
import { betaTool } from "@anthropic-ai/sdk/helpers/beta/json-schema";
import { parseDetails, parseDocument, type InvoiceDocument } from "@/lib/document";
import { checkDraft, type Draft } from "@/lib/draft";
import { formatAmount, formatDate } from "@/lib/format";
import { getInvoice, listInvoices, toDocument, type InvoiceRow } from "@/lib/invoices";
import { payUrl } from "@/lib/link";
import { listPayments, listUnmatched } from "@/lib/payments";
import { statusOf } from "@/lib/status";
import { verify, type Verdict } from "@/lib/verify";

export interface Reminder { invoiceId: string; customer: string; left: string; payBy: string; late: boolean; message: string }
export interface FileCheck { state: Verdict["state"]; reason: string; changed: string[] }
export interface Drafts { invoices: Draft[]; reminders: Reminder[] }

const xlm = (units: bigint) => `${formatAmount(units)} XLM`;
const day = (date: Date) => formatDate(BigInt(Math.floor(date.getTime() / 1000)));

function summary(row: InvoiceRow) {
  const [amount, received, expires] = [row.amount, row.received, row.expires_at].map(BigInt);
  return {
    invoice_id: row.id, customer: row.customer, amount: xlm(amount), received: xlm(received),
    left: xlm(received < amount ? amount - received : 0n), overpaid_by: xlm(received > amount ? received - amount : 0n),
    status: statusOf(amount, received), pay_by: formatDate(expires),
    late: received < amount && expires < BigInt(Math.floor(Date.now() / 1000)),
  };
}

const REASONS: Record<Exclude<Verdict["state"], "do-not-pay">, string> = {
  verified: "The merchant's signature is right and the invoice can be paid.",
  paid: "The merchant's signature is right and the invoice is already fully paid.",
  expired: "The merchant's signature is right, but the pay-by date has passed.",
  void: "The merchant's signature is right, but the invoice was cancelled.",
  unreachable: "Stellar didn't answer, so the check couldn't finish. This doesn't say the invoice is genuine.",
};
const reasonFor = (verdict: Verdict) => (verdict.state === "do-not-pay" ? verdict.reason : REASONS[verdict.state]);

// Runs the pay page's own check, then compares the file with the invoice we have under the same ID.
export async function checkFile(text: string): Promise<FileCheck> {
  let input: unknown = null;
  try { input = JSON.parse(text); } catch { /* the check turns this away */ }
  const verdict = await verify(input);
  const changed: string[] = [];
  try {
    const file = parseDocument(input);
    const row = await getInvoice(file.id);
    if (!row) changed.push("We have no invoice with this ID.");
    else changed.push(...differences(toDocument(row), file));
  } catch { /* not a readable invoice, so there is nothing to compare */ }
  return { state: verdict.state, reason: reasonFor(verdict), changed };
}

function differences(ours: InvoiceDocument, file: InvoiceDocument): string[] {
  const found: string[] = [];
  if (file.amount !== ours.amount) found.push(`The amount is ${xlm(BigInt(file.amount))}. We signed ${xlm(BigInt(ours.amount))}.`);
  if (file.expiresAt !== ours.expiresAt) found.push(`The pay-by date isn't the one we signed, ${formatDate(BigInt(ours.expiresAt))}.`);
  if (file.vault !== ours.vault) found.push("The payment address isn't our vault.");
  if (file.token !== ours.token) found.push("It asks for a different token.");
  if (file.details !== ours.details || file.salt !== ours.salt) found.push("The names, items or note are different.");
  if (file.signature !== ours.signature) found.push("The signature is different.");
  return found;
}

// Everything the assistant can do. None of these signs, pays, voids or saves anything.
// Drafts go to the page through `drafts`, and nothing happens until the merchant acts on them.
export function makeTools(drafts: Drafts, file: FileCheck | null) {
  const find = async (id: string) => {
    const row = await getInvoice(id);
    if (!row) throw new Error("There is no invoice with that ID");
    return row;
  };
  return [
    betaTool({
      name: "list_invoices",
      description: "Lists the merchant's newest invoices, up to 200. late: past the pay-by date and not fully paid. unpaid and part-paid include late ones.",
      strict: true,
      inputSchema: {
        type: "object", additionalProperties: false, required: ["show"],
        properties: { show: { type: "string", enum: ["all", "late", "unpaid", "part-paid", "paid", "overpaid"] } },
      },
      run: async ({ show }) => {
        const all = (await listInvoices()).map(summary);
        return JSON.stringify(all.filter((i) => show === "all" || (show === "late" ? i.late : i.status === show)));
      },
    }),
    betaTool({
      name: "get_invoice",
      description: "Shows one invoice: its items, note and payments, and the result of our signature check. Use it to explain why an invoice is late, part-paid, overpaid or can't be paid.",
      strict: true,
      inputSchema: {
        type: "object", additionalProperties: false, required: ["invoice_id"], properties: { invoice_id: { type: "string" } },
      },
      run: async ({ invoice_id }) => {
        const row = await find(invoice_id);
        const [payments, verdict] = await Promise.all([listPayments(row.id), verify(toDocument(row))]);
        const details = parseDetails(row.details);
        return JSON.stringify({
          ...summary(row), check: verdict.state, check_reason: reasonFor(verdict),
          items: details.lines.map((l) => ({ description: l.description, amount: xlm(BigInt(l.amount)) })), note: details.note,
          payments: payments.map((p) => ({ amount: xlm(BigInt(p.amount)), from: p.payer, paid_at: day(p.paid_at) })),
        });
      },
    }),
    betaTool({
      name: "list_unmatched_payments",
      description: "Lists money that reached the vault without matching any invoice, and that the merchant hasn't looked at yet.",
      strict: true,
      inputSchema: { type: "object", additionalProperties: false, required: [], properties: {} },
      run: async () => JSON.stringify((await listUnmatched()).map((p) => ({
        amount: xlm(BigInt(p.amount)), from: p.payer, paid_at: day(p.paid_at), invoice_id: p.invoice_id,
      }))),
    }),
    betaTool({
      name: "get_file_check",
      description: "Gives our check of the invoice file the merchant attached, and how the file differs from the invoice we signed.",
      strict: true,
      inputSchema: { type: "object", additionalProperties: false, required: [], properties: {} },
      run: () => (file ? JSON.stringify(file) : "The merchant hasn't attached a file."),
    }),
    betaTool({
      name: "draft_invoice",
      description: "Puts a draft invoice on the page for the merchant to check, change and sign. Doesn't create it.",
      strict: true,
      inputSchema: {
        type: "object", additionalProperties: false, required: ["customer", "items", "note", "days_to_pay"],
        properties: {
          customer: { type: "string" },
          items: {
            type: "array",
            items: {
              type: "object", additionalProperties: false, required: ["description", "amount"],
              properties: { description: { type: "string" }, amount: { type: "string", description: "XLM, digits only, like 12.50" } },
            },
          },
          note: { type: "string", description: "Shown to the customer. Empty if there is nothing to say." },
          days_to_pay: { type: "integer", description: "1 to 365" },
        },
      },
      run: ({ customer, items, note, days_to_pay }) => {
        const draft = { customer, lines: items.map(({ description, amount }) => ({ description, amount })), note, days: days_to_pay };
        checkDraft(draft);
        if (drafts.invoices.length >= 5) throw new Error("Only 5 drafts fit on the page");
        drafts.invoices.push(draft);
        return "The draft is on the page. It isn't an invoice until the merchant signs it.";
      },
    }),
    betaTool({
      name: "draft_reminder",
      description: "Puts a reminder on the page for the merchant to check, copy and send. Only for an invoice that isn't fully paid. Doesn't send it.",
      strict: true,
      inputSchema: {
        type: "object", additionalProperties: false, required: ["invoice_id", "message"],
        properties: { invoice_id: { type: "string" }, message: { type: "string", description: "The whole message, without a pay link" } },
      },
      run: async ({ invoice_id, message }) => {
        const row = await find(invoice_id);
        const { late, left, pay_by, status } = summary(row);
        if (status === "paid" || status === "overpaid") throw new Error("This invoice is already paid");
        if (!message.trim() || message.length > 2000) throw new Error("A reminder needs between 1 and 2000 characters");
        if (drafts.reminders.length >= 20) throw new Error("Only 20 reminders fit on the page");
        drafts.reminders.push({
          invoiceId: row.id, customer: row.customer, left, payBy: pay_by, late,
          // The link comes from our code. A late invoice takes no payment, so it gets none.
          message: late ? message.trim() : `${message.trim()}\n\n${await payUrl(row.link_token)}`,
        });
        return "The reminder is on the page. It isn't sent until the merchant sends it.";
      },
    }),
  ];
}
