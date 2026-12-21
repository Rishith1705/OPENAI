import { eq } from "drizzle-orm";
import type { RequestHandler, Response } from "express";
import type { Db } from "../db/client.ts";
import { profiles, users } from "../db/schema.ts";
import { readToken } from "./token.ts";

export type AuthedUser = {
  id: string;
  email: string | null;
  name: string;
  profile: typeof profiles.$inferSelect;
};

/** Accepts `Authorization: Bearer <token>` and loads the user. */
export const requireUser = (db: Db): RequestHandler => async (req, res, next) => {
  const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? "")?.[1];
  const userId = token && (await readToken(token));
  const [row] = userId
    ? await db.select({ id: users.id, email: users.email, name: users.name, profile: profiles })
        .from(users).innerJoin(profiles, eq(profiles.userId, users.id)).where(eq(users.id, userId))
    : [];
  if (!row) {
    res.status(401).set("WWW-Authenticate", 'Bearer realm="twiggy"')
      .json({ error: { code: "UNAUTHORIZED", message: "A valid bearer token is required" } });
    return;
  }
  res.locals.user = row satisfies AuthedUser;
  next();
};

export const currentUser = (res: Response) => res.locals.user as AuthedUser;
