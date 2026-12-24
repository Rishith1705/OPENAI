import { type LanguageModel, type ModelMessage, streamText } from "ai";
import { eq } from "drizzle-orm";
import { type AuthedUser, withExtraNeeds } from "../auth/middleware.ts";
import type { Db } from "../db/client.ts";
import { carts, type ChatEntry, conversations, type ToolNote } from "../db/schema.ts";
import { tighten } from "../domain/guardrails.ts";
import { viewCart } from "../services/cart.ts";
import { usualDishes } from "../services/orders.ts";
import { env } from "../env.ts";
import { isClearYes, liftsLimit, statedLimit, statedNeeds } from "./language.ts";
import { INSTRUCTIONS, situation } from "./prompt.ts";
import { connectTools, dishCards } from "./tools.ts";

const MAX_STEPS = 8;
const TURNS_REMEMBERED = 6;
/** A normal step takes one to five seconds, so a longer one is stuck. */
const STEP_TIMEOUT_MS = 15_000;

export type Usage = { model: string; inputTokens: number; cachedTokens: number; outputTokens: number };
export type AgentEvent =
  | { type: "text"; text: string }
  /** Drop the text streamed since the last tool call: the model failed midway and another one is taking over. */
  | { type: "retry" }
  | ({ type: "tool"; args: Record<string, unknown> } & ToolNote)
  /** The rules in force for this chat, for display. The server enforces them on its own. */
  | { type: "rules"; rules: Rules }
  | { type: "preview"; preview: Record<string, unknown>; second: boolean }
  | { type: "order"; order: Record<string, unknown> }
  /** `waited` is the part of the time spent waiting for a model's quota. */
  | { type: "done"; usage: Usage[]; milliseconds: number; waited: number };

export type Rules = { diet: string; allergens: string[]; limit: number | null };
export type NamedModel = { name: string; model: LanguageModel };

/** When each rate-limited model may be tried again. Shared by all chats, because the quota is shared too. */
const restingUntil = new Map<string, number>();

/** Records a rate limit and says whether the failure was one. */
function overQuota(name: string, err: unknown) {
  const { statusCode, responseBody } = err as { statusCode?: number; responseBody?: string };
  if (statusCode !== 429) return false;
  const seconds = Number(/"retryDelay":\s*"([\d.]+)s"/.exec(responseBody ?? "")?.[1] ?? 20);
  restingUntil.set(name, Date.now() + seconds * 1000);
  return true;
}

const TRIES_PER_MODEL = 2;

/** The model with the fewest failures that is ready soonest, or nothing when all have failed too often. */
function nextModel(models: NamedModel[], failures: Map<string, number>) {
  const wait = (m: NamedModel) => Math.max(0, (restingUntil.get(m.name) ?? 0) - Date.now());
  const failed = (m: NamedModel) => failures.get(m.name) ?? 0;
  const usable = models.filter((m) => failed(m) < TRIES_PER_MODEL);
  if (!usable.length) return undefined;
  const best = usable.reduce((a, b) => (wait(b) - wait(a) || failed(b) - failed(a)) < 0 ? b : a);
  // Chats waiting for the same model would otherwise all wake together and exceed the quota again.
  const spread = wait(best) ? Math.random() * 2000 : 0;
  return { ...best, wait: Math.max(wait(best) + spread, failed(best) ? 1000 : 0) };
}

const CART_CHANGES = new Set(["add_to_cart", "update_cart_item"]);

export async function loadConversation(db: Db, userId: string) {
  await db.insert(conversations).values({ userId }).onConflictDoNothing();
  const [row] = await db.select().from(conversations).where(eq(conversations.userId, userId));
  return row!;
}

async function cartVersion(db: Db, userId: string) {
  const [cart] = await db.select({ version: carts.version }).from(carts).where(eq(carts.userId, userId));
  return cart!.version;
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
  const lastReply = chat.log.findLast((e) => e.kind === "assistant")?.text ?? "";
  // A limit restricts what Genie picks. It holds until the user gives another one, asks for more, places the
  // order, or changes the cart without Genie (in the cart panel, through a friend, or from another assistant).
  const changedByPerson = chat.cartVersion !== null && chat.cartVersion !== (await cartVersion(db, user.id));
  const agreesToPreview = chat.pendingConfirmationId !== null && isClearYes(text);
  const limit = statedLimit(text) ??
    (changedByPerson || (!agreesToPreview && liftsLimit(text, lastReply)) ? null : chat.spendLimit);

  // The user can only agree to a preview that was on screen before this message.
  let approved = agreesToPreview ? chat.pendingConfirmationId! : undefined;
  let pending = chat.pendingConfirmationId;
  let ordered = false;
  let shownPreview: { total: number; second: boolean } | undefined;

  emit({ type: "rules", rules: { diet: eater.profile.diet, allergens: eater.profile.allergens, limit } });

  const tools: ToolNote[] = [];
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
    async before(name, args) {
      if (name === "preview_order" && limit) {
        const { total } = await viewCart(db, eater);
        if (total > limit) {
          return { refuse: `The cart is ₹${total} but the user's limit is ₹${limit}. Find something within the limit, or remove the dish, tell the user the lowest price you found and ask whether to go above it.`,
            shown: `the cart is ₹${total}, over your ₹${limit} limit` };
        }
      }
      if (name !== "place_order") return args;
      if (!approved) return { refuse: "The user has not said yes to a preview yet. Show the preview and wait for their reply.", shown: "you have not said yes to a preview yet" };
      const confirmation_id = approved;
      approved = undefined;
      return { confirmation_id };
    },
    after({ name, args, ok, data, summary }) {
      const note: ToolNote = { name, summary, ok };
      if (name === "search_restaurants" && ok) {
        note.dishes = dishCards(data);
        note.hidden = { allergen: data.hidden.allergen, diet: data.hidden.diet };
      }
      tools.push(note);
      emit({ type: "tool", ...note, args });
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
      if (limit && ok && CART_CHANGES.has(name) && data.total > limit) {
        return { warning: `The total ₹${data.total} is above the user's ₹${limit} limit, so it cannot be previewed.` };
      }
    },
  });

  const [cart, usual] = await Promise.all([viewCart(db, eater), usualDishes(db, user)]);
  const history = recentTurns(chat.messages as ModelMessage[]);
  const fresh: ModelMessage[] = [{ role: "user", content: text }];
  const usage: Usage[] = [];
  const instructions = `${INSTRUCTIONS}\n\nNOW\n${situation(eater, cart, usual, now, Boolean(pending), limit)}`;
  const mustPlace = Boolean(approved);
  const { place_order: placeOrder, ...otherTools } = mcpTools;
  let reply = "";
  let waited = 0;

  async function step(index: number): Promise<boolean> {
    let failure: unknown;
    const failures = new Map<string, number>();
    const waitedBefore = waited;
    // Rate limits are limited by time. Other failures are limited by the number of tries.
    for (let next = nextModel(models, failures); next; next = nextModel(models, failures)) {
      signal?.throwIfAborted();
      const { name, model, wait } = next;
      if (waited - waitedBefore + wait > env.MODEL_MAX_WAIT_SECONDS * 1000) break;
      if (wait) await new Promise((r) => setTimeout(r, wait));
      waited += wait;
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
        if (!overQuota(name, err)) failures.set(name, (failures.get(name) ?? 0) + 1);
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
      .set({ messages, log: log.slice(-100), needs, pendingConfirmationId: pending, spendLimit: ordered ? null : limit,
        cartVersion: await cartVersion(db, user.id), updatedAt: new Date() })
      .where(eq(conversations.userId, user.id));
  }
  emit({ type: "done", usage, milliseconds: Math.round(performance.now() - started), waited: Math.round(waited) });
}
