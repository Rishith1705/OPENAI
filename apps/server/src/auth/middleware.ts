import { eq } from "drizzle-orm";
import type { RequestHandler, Response } from "express";
import type { Db } from "../db/client.ts";
import { profiles, users } from "../db/schema.ts";
import { type Needs, tighten } from "../domain/guardrails.ts";
import { readToken } from "./token.ts";

export type AuthedUser = {
  id: string;
  email: string | null;
  name: string;
  profile: typeof profiles.$inferSelect;
  /** Needs that apply on top of the profile for this request, such as ones stated in chat. */
  extraNeeds?: Partial<Needs>;
};

export const withExtraNeeds = (user: AuthedUser, extra: Partial<Needs>): AuthedUser => ({
  ...user, extraNeeds: tighten({ diet: "nonveg", allergens: [], ...user.extraNeeds }, extra),
  profile: { ...user.profile, ...tighten(user.profile, extra) },
});

export async function loadUser(db: Db, userId: string): Promise<AuthedUser | undefined> {
  const [row] = await db.select({ id: users.id, email: users.email, name: users.name, profile: profiles })
    .from(users).innerJoin(profiles, eq(profiles.userId, users.id)).where(eq(users.id, userId));
  return row;
}

/** Accepts `Authorization: Bearer <token>` and loads the user. */
export const requireUser = (db: Db): RequestHandler => async (req, res, next) => {
  const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  const userId = token && (await readToken(token));
  const user = userId ? await loadUser(db, userId) : undefined;
  if (!user) {
    res.status(401).set("WWW-Authenticate", 'Bearer realm="twiggy"')
      .json({ error: { code: "UNAUTHORIZED", message: "A valid bearer token is required" } });
    return;
  }
  res.locals.user = user;
  next();
};

export const currentUser = (res: Response) => res.locals.user as AuthedUser;
