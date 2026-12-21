import type { z } from "zod";
import type { Db } from "./db/client.ts";
import { carts, profiles, users } from "./db/schema.ts";
import type { profileInput } from "./domain/profile.ts";

/** Creates the user, profile and empty cart together. Returns undefined if the email is taken. */
export async function createUser(
  db: Db, user: typeof users.$inferInsert, profile: z.output<typeof profileInput>,
) {
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(users).values(user).onConflictDoNothing({ target: users.email }).returning();
    if (!row) return undefined;
    await tx.insert(profiles).values({ userId: row.id, ...profile });
    await tx.insert(carts).values({ userId: row.id });
    return row;
  });
}
