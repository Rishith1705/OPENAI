import { type LanguageModel, type ModelMessage, streamText } from "ai";
import { eq } from "drizzle-orm";
import { type AuthedUser, withExtraNeeds } from "../auth/middleware.ts";
import type { Db } from "../db/client.ts";
import { type ChatEntry, conversations } from "../db/schema.ts";
import { tighten } from "../domain/guardrails.ts";
import { viewCart } from "../services/cart.ts";
import { usualDishes } from "../services/orders.ts";
import { env } from "../env.ts";
import { isClearYes, statedLimit, statedNeeds } from "./language.ts";
import { INSTRUCTIONS, situation } from "./prompt.ts";
import { connectTools } from "./tools.ts";

const MAX_STEPS = 8;
const TURNS_REMEMBERED = 6;
const STEP_TIMEOUT_MS = 30_000;

export type Usage = { model: string; inputTokens: number; cachedTokens: number; outputTokens: number };
export type AgentEvent =
  | { type: "text"; text: string }
  /** Drop the text streamed since the last tool call: the model failed midway and another one is taking over. */
  | { type: "retry" }
  | { type: "tool"; name: string; summary: string; ok: boolean; args: Record<string, unknown> }
  | { type: "preview"; preview: Record<string, unknown>; second: boolean }
  | { type: "order"; order: Record<string, unknown> }
  /** `waited` is the part of the time spent waiting for a model's quota. */
  | { type: "done"; usage: Usage[]; milliseconds: number; waited: number };

export type NamedModel = { name: string; model: LanguageModel };

/** When each rate-limited model may be tried again. Shared by all chats, because the quota is shared too. */
const restingUntil = new Map<string, number>();

function noteFailure(name: string, err: unknown) {
  const { statusCode, responseBody } = err as { statusCode?: number; responseBody?: string };
  if (statusCode !== 429) return;
  const seconds = Number(/"retryDelay":\s*"([\d.]+)s"/.exec(responseBody ?? "")?.[1] ?? 20);
  restingUntil.set(name, Date.now() + seconds * 1000);
}

/** The first model that is not resting, or the one that is ready soonest. */
function nextModel(models: NamedModel[], failed: Set<string>) {
  const fresh = models.filter((m) => !failed.has(m.name));
  const wait = (m: NamedModel) => Math.max(0, (restingUntil.get(m.name) ?? 0) - Date.now());
  const pool = fresh.length ? fresh : models;
  const best = pool.reduce((a, b) => (wait(b) < wait(a) ? b : a));
  return { ...best, wait: wait(best) };
}

const CART_CHANGES = new Set(["add_to_cart", "update_cart_item"]);

export async function loadConversation(db: Db, userId: string) {
  await db.insert(conversations).values({ userId }).onConflictDoNothing();
  const [row] = await db.select().from(conversations).where(eq(conversations.userId, userId));
  return row!;
}

/** Keeps the latest turns whole, so every tool result still follows the call it answers. */
function recentTurns(messages: ModelMessage[]) {
  const starts = messages.flatMap((m, i) => (m.role === "user" ? [i] : []));
  return messages.slice(starts.at(-TURNS_REMEMBERED) ?? 0);
}

export async function runTurn({ db, user, text, models, emit, signal, now = new Date() }: {
  db: Db; user: AuthedUser; text: string; models: NamedModel[];
  emit: (event: AgentEvent) => void; signal?: AbortSignal; now?: Date;
}) {
  const started = performance.now();
  const chat = await loadConversation(db, user.id);
  const needs = tighten({ diet: "nonveg", ...chat.needs }, statedNeeds(text));
  const eater = withExtraNeeds(user, needs);
  const limit = statedLimit(text);

  // The user can only agree to a preview that was on screen before this message.
  let approved = chat.pendingConfirmationId && isClearYes(text) ? chat.pendingConfirmationId : undefined;
  let pending = chat.pendingConfirmationId;
  let ordered = false;
  let shownPreview: { total: number; second: boolean } | undefined;

  const tools: { name: string; summary: string; ok: boolean }[] = [];
  const cards: ChatEntry[] = [];
  const showPreview = (preview: Record<string, any>, second: boolean) => {
    pending = preview.confirmation_id;
    shownPreview = { total: preview.total, second };
    // One preview per turn: a newer one replaces the older card.
    const old = cards.findIndex((c) => c.kind === "preview");
    if (old >= 0) cards.splice(old, 1);
    cards.push({ kind: "preview", preview, second });
    emit({ type: "preview", preview, second });
  };

  const { tools: mcpTools, close } = await connectTools(db, eater, {
    before(name, args) {
      if (name !== "place_order") return args;
      if (!approved) return { refuse: "The user has not said yes to a preview yet. Show the preview and wait for their reply." };
      const confirmation_id = approved;
      approved = undefined;
      return { confirmation_id };
    },
    after({ name, args, ok, data, summary }) {
      tools.push({ name, summary, ok });
      emit({ type: "tool", name, summary, ok, args });
      if (CART_CHANGES.has(name) && ok) pending = null;
      if (name === "preview_order" && ok) showPreview(data, false);
      if (name === "place_order") {
        pending = null;
        if (ok && data.placed) {
          ordered = true;
          cards.push({ kind: "order", order: data.order });
          emit({ type: "order", order: data.order });
        } else if (ok) showPreview(data, true);
      }
      if (limit && ok && (CART_CHANGES.has(name) || name === "preview_order") && data.total > limit) {
        return { warning: `The total ₹${data.total} is above the ₹${limit} limit the user just gave. Fix the cart, or tell them.` };
      }
    },
  });

  const [cart, usual] = await Promise.all([viewCart(db, eater), usualDishes(db, user)]);
  const history = recentTurns(chat.messages as ModelMessage[]);
  const fresh: ModelMessage[] = [{ role: "user", content: text }];
  const usage: Usage[] = [];
  const instructions = `${INSTRUCTIONS}\n\nNOW\n${situation(eater, cart, usual, now, Boolean(pending))}`;
  const mustPlace = Boolean(approved);
  const { place_order: placeOrder, ...otherTools } = mcpTools;
  let reply = "";
  let waited = 0;

  async function step(index: number): Promise<boolean> {
    let failure: unknown;
    const failed = new Set<string>();
    // Every model gets two tries, because "busy" answers often clear within a few seconds.
    for (let attempt = 0; attempt < models.length * 2; attempt++) {
      signal?.throwIfAborted();
      if (attempt === models.length) failed.clear();
      const { name, model, wait } = nextModel(models, failed);
      const pause = Math.max(wait, attempt >= models.length ? 1000 : 0);
      if (pause > env.MODEL_MAX_WAIT_SECONDS * 1000) break;
      if (pause) await new Promise((r) => setTimeout(r, pause));
      waited += pause;
      const before = reply.length;
      const toolsBefore = tools.length;
      try {
        const canPlace = mustPlace && index === 0 && placeOrder;
        const result = streamText({
          model, instructions, messages: [...history, ...fresh], maxRetries: 0, temperature: 0.2,
          // place_order exists only right after a clear yes, and then it is the only possible first step.
          tools: canPlace ? { place_order: placeOrder } : otherTools,
          toolChoice: canPlace ? { type: "tool", toolName: "place_order" } : index === MAX_STEPS - 1 ? "none" : "auto",
          abortSignal: AbortSignal.any([AbortSignal.timeout(STEP_TIMEOUT_MS), ...(signal ? [signal] : [])]),
          onError: () => {},
        });
        for await (const part of result.fullStream) {
          if (part.type === "text-delta") {
            reply += part.text;
            emit({ type: "text", text: part.text });
          } else if (part.type === "error") throw part.error;
          else if (part.type === "abort") throw new Error("The model took too long");
        }
        const used = await result.usage;
        usage.push({
          model: name, inputTokens: used.inputTokens ?? 0, outputTokens: used.outputTokens ?? 0,
          cachedTokens: used.inputTokenDetails?.cacheReadTokens ?? 0,
        });
        fresh.push(...(await result.response).messages);
        const more = (await result.finishReason) === "tool-calls";
        if (more && reply.length > before) {
          reply += "\n\n";
          emit({ type: "text", text: "\n\n" });
        }
        return more;
      } catch (err) {
        failure = err;
        failed.add(name);
        noteFailure(name, err);
        console.warn(`Genie: ${name} failed: ${err instanceof Error ? err.message.slice(0, 160) : err}`);
        // A tool already ran, so repeating the step could repeat its effect. Finish with what we have.
        if (tools.length > toolsBefore) return false;
        if (reply.length > before) {
          reply = reply.slice(0, before);
          emit({ type: "retry" });
        }
      }
    }
    throw failure ?? new Error("Every model is over its quota");
  }

  try {
    for (let i = 0; i < MAX_STEPS && (await step(i)); i++);
    if (!reply.trim()) {
      // The facts are known even when the model says nothing.
      reply = ordered ? "Your order is placed."
        : shownPreview?.second ? `The total is ₹${shownPreview.total}, above ₹2,000. Reply yes once more to order.`
        : shownPreview ? `Here is your order for ₹${shownPreview.total}. Reply yes to place it.`
        : "Sorry, I could not finish that. Could you say it another way?";
      fresh.push({ role: "assistant", content: reply });
      emit({ type: "text", text: reply });
    }
  } finally {
    await close();
    // Save even after a failure: tools may already have changed the cart or placed the order.
    const complete = fresh.at(-1)?.role === "assistant";
    const messages = complete ? [...history, ...fresh] : history;
    const log: ChatEntry[] = [...chat.log, { kind: "user", text }, { kind: "assistant", text: reply.trim(), tools }, ...cards];
    await db.update(conversations)
      .set({ messages, log: log.slice(-100), needs, pendingConfirmationId: pending, updatedAt: new Date() })
      .where(eq(conversations.userId, user.id));
  }
  emit({ type: "done", usage, milliseconds: Math.round(performance.now() - started), waited });
}
