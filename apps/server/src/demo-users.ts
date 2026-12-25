import { inArray } from "drizzle-orm";
import { hashPassword } from "./auth/password.ts";
import type { Db } from "./db/client.ts";
import { users } from "./db/schema.ts";
import { profileInput } from "./domain/profile.ts";
import { createUser } from "./users.ts";

/** Shared test accounts for reviewers. The password is public on purpose: these hold no real data. */
export const DEMO_PASSWORD = "genie-demo-2026";
export const DEMO_USERS = [
  { email: "veg@demo.twiggy", name: "Veg demo", profile: { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 400 } },
  { email: "nonveg@demo.twiggy", name: "Non-veg demo", profile: { diet: "nonveg", allergens: ["shellfish"], city: "Mumbai" } },
  { email: "jain@demo.twiggy", name: "Jain demo", profile: { diet: "jain", allergens: ["gluten"], city: "Delhi" } },
] as const;

/** Creates any demo account that does not exist yet. Existing ones are left as they are. */
export async function ensureDemoUsers(db: Db) {
  const found = await db.select({ email: users.email }).from(users)
    .where(inArray(users.email, DEMO_USERS.map((u) => u.email)));
  const have = new Set(found.map((u) => u.email));
  for (const demo of DEMO_USERS.filter((u) => !have.has(u.email))) {
    await createUser(db, { email: demo.email, name: demo.name, passwordHash: await hashPassword(DEMO_PASSWORD) },
      profileInput.parse(demo.profile));
  }
}
