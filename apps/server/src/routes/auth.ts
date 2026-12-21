import { eq } from "drizzle-orm";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { currentUser, requireUser } from "../auth/middleware.ts";
import { hashPassword, verifyPassword } from "../auth/password.ts";
import { issueToken } from "../auth/token.ts";
import type { Db } from "../db/client.ts";
import { profiles, users } from "../db/schema.ts";
import { profileInput, profileView } from "../domain/profile.ts";
import { AppError } from "../errors.ts";
import { bumpCart } from "../services/cart.ts";
import { createUser } from "../users.ts";

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const signupBody = z.object({
  email,
  password: z.string().min(8).max(200),
  name: z.string().trim().min(1).max(100),
  profile: profileInput,
});
const loginBody = z.object({ email, password: z.string().max(200) });

export function authRoutes(db: Db) {
  const router = Router();
  const limiter = rateLimit({
    windowMs: 15 * 60_000, limit: 30, standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: { code: "RATE_LIMITED", message: "Too many attempts. Try again in a few minutes." } },
  });

  router.post("/auth/signup", limiter, async (req, res) => {
    const body = signupBody.parse(req.body);
    const user = await createUser(db, {
      email: body.email, passwordHash: await hashPassword(body.password), name: body.name,
    }, body.profile);
    if (!user) throw new AppError(409, "EMAIL_TAKEN", "An account with this email already exists");
    res.status(201).json({ token: await issueToken(user.id) });
  });

  router.post("/auth/login", limiter, async (req, res) => {
    const body = loginBody.parse(req.body);
    const [user] = await db.select().from(users).where(eq(users.email, body.email));
    const ok = await verifyPassword(user?.passwordHash, body.password);
    if (!user || !ok) throw new AppError(401, "BAD_CREDENTIALS", "Wrong email or password");
    res.json({ token: await issueToken(user.id) });
  });

  router.get("/me", requireUser(db), (_req, res) => {
    const { id, email, name, profile } = currentUser(res);
    res.json({ id, email, name, profile: profileView(profile) });
  });

  router.put("/me/profile", requireUser(db), async (req, res) => {
    const input = profileInput.parse(req.body);
    const userId = currentUser(res).id;
    const updated = await db.transaction(async (tx) => {
      // A new address, diet or allergen makes any earlier order preview wrong, so cancel those.
      await bumpCart(tx, userId);
      const [row] = await tx.update(profiles).set(input).where(eq(profiles.userId, userId)).returning();
      return row!;
    });
    res.json({ profile: profileView(updated) });
  });

  return router;
}
