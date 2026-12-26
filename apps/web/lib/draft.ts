// The rules for a new invoice, whether the merchant typed it or the assistant drafted it.
import { parseAmount } from "./format";

export interface Draft { customer: string; lines: { description: string; amount: string }[]; note: string; days: number }

const text = (value: string, max: number) => {
  const s = value.trim();
  if (s.length > max) throw new Error("That text is too long");
  return s;
};

// Throws if the invoice can't be made. Amounts come in as "12.50" and go out in the smallest unit.
export function checkDraft(draft: Draft) {
  const customer = text(draft.customer, 120);
  if (!customer) throw new Error("Enter the customer's name");
  if (!Number.isInteger(draft.days) || draft.days < 1 || draft.days > 365) throw new Error("Days to pay must be between 1 and 365");
  const lines = draft.lines.map((line) => {
    const description = text(line.description, 200);
    const amount = parseAmount(line.amount);
    if (!description || amount === 0n) throw new Error("Every item needs a description and an amount above zero");
    return { description, amount: amount.toString() };
  });
  if (lines.length < 1 || lines.length > 20) throw new Error("Add between 1 and 20 items");
  return { customer, lines, note: text(draft.note, 1000) };
}
