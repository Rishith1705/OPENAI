import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { currentUser, requireUser } from "../auth/middleware.ts";
import type { Db } from "../db/client.ts";
import { addAsGuest, GUEST_MAX_QUANTITY, startGroup, viewGroup } from "../services/group.ts";

const guestBody = z.object({
  guestName: z.string().trim().min(1).max(40),
  dishId: z.string(),
  quantity: z.number().int().min(1).max(GUEST_MAX_QUANTITY).default(1),
  allergens: z.array(z.string().max(40)).max(30).default([]),
});

/** The link itself is the permission, so its code is long and random and stops working after two hours. */
export function groupRoutes(db: Db) {
  const router = Router();
  const limiter = rateLimit({
    windowMs: 60_000, limit: 60, standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many requests. Try again in a minute." } },
  });
  router.post("/group", requireUser(db), async (_req, res) => void res.json(await startGroup(db, currentUser(res))));
  router.get("/group/:code", limiter, async (req, res) => void res.json(await viewGroup(db, req.params.code as string)));
  router.post("/group/:code/items", limiter, async (req, res) => {
    res.json(await addAsGuest(db, req.params.code as string, guestBody.parse(req.body)));
  });
  return router;
}
