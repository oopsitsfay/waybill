import "server-only";
import { PROMPT } from "./prompt";
import { makeTools, type Drafts, type FileCheck } from "./tools";

export type Reply = Drafts & { answer: string };

interface ToolCall { id: string; type: "function"; function: { name: string; arguments: string } }
type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
interface Choice { finish_reason: string; message: { content: string | null; tool_calls?: ToolCall[] } }

// Any service with the same chat API works. Changing it means changing who gets the data: see the note on the page.
const URL = process.env.AGENT_URL || "https://api.groq.com/openai/v1/chat/completions";
const TURNS = 8;
const PATIENCE = 100_000; // milliseconds for the whole question

export const isReady = () => !!process.env.AGENT_API_KEY && !!process.env.AGENT_MODEL;

class Refused extends Error {
  constructor(readonly status: number, detail: string) { super(`The AI service answered ${status}: ${detail}`); }
}

async function think(messages: Message[], tools: object[], deadline: number): Promise<Choice> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${process.env.AGENT_API_KEY}` },
      // The free plan counts tokens per minute, so the model answers without thinking out loud first.
      body: JSON.stringify({
        model: process.env.AGENT_MODEL, messages, tools, max_completion_tokens: 1500, temperature: 0.2,
        reasoning_effort: "none", reasoning_format: "hidden",
      }),
      signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
    });
    if (response.ok) {
      const choice = (await response.json()).choices?.[0];
      if (!choice?.message) throw new Error("The AI service sent an empty answer");
      return choice;
    }
    const detail = (await response.text()).slice(0, 300);
    const wait = (Number(response.headers.get("retry-after")) || 2) * 1000;
    // Busy, briefly down, or the model wrote a broken tool call. All three often pass on a second try.
    const worthIt = response.status === 429 || response.status >= 500 || detail.includes("tool_use_failed");
    if (!worthIt || attempt >= 3 || Date.now() + wait > deadline - 5_000) throw new Refused(response.status, detail);
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

export async function ask(question: string, file: FileCheck | null): Promise<Reply> {
  const drafts: Drafts = { invoices: [], reminders: [] };
  const tools = makeTools(drafts, file);
  const offered = tools.map(({ name, description, parameters }) => ({ type: "function", function: { name, description, parameters } }));
  const deadline = Date.now() + PATIENCE;
  const messages: Message[] = [
    { role: "system", content: PROMPT },
    { role: "user", content: file ? `${question}\n\n(I attached an invoice file.)` : question },
  ];

  for (let turn = 0; turn < TURNS; turn++) {
    const { finish_reason, message } = await think(messages, offered, deadline);
    const calls = message.tool_calls ?? [];
    if (finish_reason === "stop" && !calls.length) {
      return { answer: message.content?.trim() || "Done. Check the drafts below.", ...drafts };
    }
    // Anything else was cut off, so its calls may be incomplete.
    if (finish_reason !== "tool_calls" || !calls.length) break;
    messages.push({ role: "assistant", content: message.content, tool_calls: calls });
    for (const call of calls) {
      let content: string;
      try {
        const tool = tools.find((t) => t.name === call.function.name);
        if (!tool) throw new Error("There is no such tool");
        content = await tool.run(JSON.parse(call.function.arguments || "{}"));
      } catch (error) {
        content = `Error: ${error instanceof Error ? error.message : "that didn't work"}`;
      }
      messages.push({ role: "tool", tool_call_id: call.id, content });
    }
  }
  return { answer: "I couldn't finish that. Try asking for one thing at a time.", invoices: [], reminders: [] };
}

export function explainError(error: unknown): string {
  console.error(error);
  const status = error instanceof Refused ? error.status : 0;
  if (status === 401 || status === 403) return "The assistant's key wasn't accepted. Check AGENT_API_KEY.";
  if (status === 429 || status === 413) return "The free limit is used up for now. Try again in a few minutes, or tomorrow.";
  return "The assistant didn't answer. Try again.";
}
