import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { issueToken } from "../auth/token.ts";
import type { Db } from "../db/client.ts";
import { profileInput, profileView } from "../domain/profile.ts";
import { createUser } from "../users.ts";

/**
 * Required by the brief: creates a fresh user with the given profile and returns its token.
 * It is public, so it must only ever create new users and never return a token for an existing one.
 */
export function evalRoutes(db: Db) {
  const router = Router();
  const limiter = rateLimit({
    windowMs: 60_000, limit: 120, standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many test users. Wait a minute." } },
  });
  router.post("/eval/token", limiter, async (req, res) => {
    const input = profileInput.parse(req.body);
    const user = await createUser(db, { name: "Eval user", isEval: true }, input);
    res.json({ token: await issueToken(user!.id), profile: profileView({ userId: user!.id, ...input }) });
  });
  return router;
}
