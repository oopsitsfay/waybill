"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { parseAmount } from "@/lib/format";
import { createInvoice } from "@/lib/invoices";
import { markReviewed } from "@/lib/payments";
import { requireMerchant, signIn, signOut } from "@/lib/session";

export interface FormState { error: string }

const text = (value: FormDataEntryValue | null, max: number) => {
  const s = typeof value === "string" ? value.trim() : "";
  if (s.length > max) throw new Error("That text is too long");
  return s;
};

export async function signInAction(_: FormState, form: FormData): Promise<FormState> {
  // Slows down guessing.
  await new Promise((resolve) => setTimeout(resolve, 500));
  if (!(await signIn(String(form.get("password") ?? "")))) return { error: "That password isn't right." };
  redirect("/dashboard");
}

export async function signOutAction() {
  await signOut();
  redirect("/login");
}

export async function markReviewedAction(form: FormData) {
  await requireMerchant();
  await markReviewed(form.getAll("event").map(String));
  revalidatePath("/dashboard");
}

export async function createInvoiceAction(_: FormState, form: FormData): Promise<FormState> {
  await requireMerchant();
  let id: string;
  try {
    const customer = text(form.get("customer"), 120);
    if (!customer) return { error: "Enter the customer's name." };
    const days = Number(form.get("days"));
    if (!Number.isInteger(days) || days < 1 || days > 365) return { error: "Days to pay must be between 1 and 365." };

    const amounts = form.getAll("amount");
    const lines = form.getAll("description").map((value, i) => {
      const description = text(value, 200);
      const amount = parseAmount(String(amounts[i] ?? ""));
      if (!description || amount === 0n) throw new Error("Every item needs a description and an amount above zero");
      return { description, amount: amount.toString() };
    });
    if (lines.length < 1 || lines.length > 20) return { error: "Add between 1 and 20 items." };

    const expiresAt = BigInt(Math.floor(Date.now() / 1000) + days * 86_400);
    id = await createInvoice({ customer, lines, note: text(form.get("note"), 1000), expiresAt });
  } catch (error) {
    console.error(error);
    return { error: error instanceof Error ? `${error.message}.` : "The invoice wasn't created." };
  }
  redirect(`/invoices/${id}`);
}
