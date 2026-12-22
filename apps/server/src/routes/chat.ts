import { eq } from "drizzle-orm";
import { type Response, Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { partOfDay } from "../agent/prompt.ts";
import { loadConversation, type NamedModel, runTurn } from "../agent/turn.ts";
import { currentUser, requireUser } from "../auth/middleware.ts";
import type { Db } from "../db/client.ts";
import { conversations } from "../db/schema.ts";
import type { City } from "../domain/cities.ts";
import { tighten } from "../domain/guardrails.ts";
import { AppError } from "../errors.ts";
import { viewCart } from "../services/cart.ts";
import { groupStatus } from "../services/group.ts";
import { listOrders, usualDishes } from "../services/orders.ts";
import { openStream } from "../sse.ts";
import { weatherIdea, weatherIn } from "../weather.ts";

const POLL_MS = 3000;
const chatBody = z.object({ message: z.string().trim().min(1).max(1000) });

const IDEAS: Record<string, string[]> = {
  "breakfast time": ["Idli or dosa for breakfast, under ₹250", "Something light and not spicy", "A quick breakfast within 30 minutes"],
  "lunch time": ["A filling lunch under ₹300", "Biryani for two", "A healthy lunch, not spicy"],
  "snack time": ["Chaat or vada pav as an evening snack", "Something sweet under ₹200", "A spicy snack within 30 minutes"],
  "dinner time": ["Something spicy under ₹300 within 40 minutes", "Dinner for two, highly rated", "Aaj kuch halka khana hai"],
  "late night": ["Something quick, I'm hungry late", "A dessert under ₹200", "Kuch spicy khilao, 300 ke andar"],
};

export function chatRoutes(db: Db, models: NamedModel[]) {
  const router = Router();
  // One turn at a time per user, so two messages cannot interleave in one conversation.
  const busy = new Set<string>();
  const limits = { windowMs: 60_000, standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "That is a lot of messages. Give me a minute." } } } as const;
  // Per user, so people on one network do not block each other. The wider limit by address stops
  // someone creating many test users to use up the model quota.
  const perUser = rateLimit({ ...limits, limit: 20, keyGenerator: (_req, res) => currentUser(res as Response).id });
  const perAddress = rateLimit({ ...limits, limit: 60 });
  router.use(["/chat", "/events", "/suggestions"], requireUser(db));

  router.get("/chat", async (_req, res) => {
    const user = currentUser(res);
    const chat = await loadConversation(db, user.id);
    const { diet, allergens } = tighten(user.profile, chat.needs);
    res.json({ log: chat.log, awaitingYes: chat.pendingConfirmationId !== null, rules: { diet, allergens, limit: chat.spendLimit } });
  });

  router.delete("/chat", async (_req, res) => {
    const { id } = currentUser(res);
    if (busy.has(id)) throw new AppError(409, "CHAT_BUSY", "Genie is still replying");
    await db.delete(conversations).where(eq(conversations.userId, id));
    res.status(204).end();
  });

  router.post("/chat", perAddress, perUser, async (req, res) => {
    const { message } = chatBody.parse(req.body);
    const user = currentUser(res);
    if (!models.length) throw new AppError(503, "CHAT_OFF", "Genie needs a GEMINI_API_KEY on the server");
    if (busy.has(user.id)) throw new AppError(409, "CHAT_BUSY", "Genie is still replying to your last message");
    busy.add(user.id);
    const send = openStream(res);
    try {
      // The turn finishes even if the browser leaves, so the cart and the chat log stay in step.
      await runTurn({ db, user, text: message, models, emit: send });
    } catch (err) {
      console.error("Genie turn failed:", err instanceof Error ? err.message : err);
      send({ type: "error", message: "Genie is very busy right now. Nothing was ordered. Please try again in a moment." });
    } finally {
      busy.delete(user.id);
      res.end();
    }
  });

  router.get("/suggestions", async (_req, res) => {
    const user = currentUser(res);
    const [[usual], weather] = await Promise.all([usualDishes(db, user), weatherIn(user.profile.city as City)]);
    const time = partOfDay(new Date());
    const personal = [usual && `My usual ${usual.name} from ${usual.restaurant}`, weatherIdea(weather, user.profile.city)].filter(Boolean);
    res.json({ time, weather, ideas: [...personal, ...IDEAS[time]!].slice(0, 4) });
  });

  /** Pushes the cart and recent orders whenever they change, from whichever client changed them. */
  router.get("/events", async (_req, res) => {
    const user = currentUser(res);
    const send = openStream(res);
    let last = "";
    let open = true;
    res.on("close", () => { open = false; });
    while (open) {
      try {
        const [cart, group, orders] = await Promise.all([viewCart(db, user), groupStatus(db, user.id), listOrders(db, user, 3)]);
        const state = JSON.stringify({ cart, group, orders });
        if (state !== last) send({ cart, group, orders });
        else res.write(": still here\n\n");
        last = state;
      } catch (err) {
        console.error("Live updates failed:", err instanceof Error ? err.message : err);
        res.end();
        return;
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  });
  return router;
}
