import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { PROMPT } from "./prompt";
import { makeTools, type Drafts, type FileCheck } from "./tools";

export type Reply = Drafts & { answer: string };

export const isReady = () => !!process.env.ANTHROPIC_API_KEY && !!process.env.AGENT_MODEL;

export async function ask(question: string, file: FileCheck | null): Promise<Reply> {
  const drafts: Drafts = { invoices: [], reminders: [] };
  const client = new Anthropic({ timeout: 90_000, maxRetries: 1 });
  const final = await client.beta.messages.toolRunner({
    model: process.env.AGENT_MODEL!,
    max_tokens: 16_000,
    max_iterations: 10,
    output_config: { effort: "medium" },
    // If a safety filter turns the request away by mistake, another model answers it.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    // Each question stands alone, so nothing is kept for a next turn.
    thread: false,
    system: PROMPT,
    tools: makeTools(drafts, file),
    messages: [{ role: "user", content: file ? `${question}\n\n(I attached an invoice file.)` : question }],
  });
  // Anything else means it was cut off, so its drafts may be incomplete.
  if (final.stop_reason !== "end_turn") {
    console.error("assistant stopped early:", final.stop_reason);
    return { answer: "I couldn't finish that. Try asking for one thing at a time.", invoices: [], reminders: [] };
  }
  const answer = final.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("\n").trim();
  return { answer: answer || "Done. Check the drafts below.", ...drafts };
}

export function explainError(error: unknown): string {
  console.error(error);
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return "The assistant's API key wasn't accepted. Check ANTHROPIC_API_KEY.";
  }
  if (error instanceof Anthropic.RateLimitError) return "The assistant is busy. Try again in a minute.";
  if (error instanceof Anthropic.BadRequestError) return "The assistant couldn't take that request. Check that its Claude account has credit.";
  return "The assistant didn't answer. Try again.";
}
