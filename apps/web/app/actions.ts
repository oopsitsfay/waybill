"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { checkDraft } from "@/lib/draft";
import { createInvoice } from "@/lib/invoices";
import { markReviewed } from "@/lib/payments";
import { requireMerchant, signIn, signOut } from "@/lib/session";

export interface FormState { error: string }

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
    const amounts = form.getAll("amount");
    const days = Number(form.get("days"));
    const invoice = checkDraft({
      customer: String(form.get("customer") ?? ""), note: String(form.get("note") ?? ""), days,
      lines: form.getAll("description").map((value, i) => ({ description: String(value), amount: String(amounts[i] ?? "") })),
    });
    id = await createInvoice({ ...invoice, expiresAt: BigInt(Math.floor(Date.now() / 1000) + days * 86_400) });
  } catch (error) {
    console.error(error);
    return { error: error instanceof Error ? `${error.message}.` : "The invoice wasn't created." };
  }
  redirect(`/invoices/${id}`);
}
