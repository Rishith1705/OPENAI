import { count, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { DbHandle } from "../src/db/client.ts";
import { dishes, restaurants } from "../src/db/schema.ts";
import { seed } from "../src/db/seed.ts";
import { REPO_ROOT } from "../src/env.ts";
import { openTestDb } from "./helpers.ts";

let handle: DbHandle;
beforeAll(async () => {
  handle = await openTestDb();
  await seed(handle.db, `${REPO_ROOT}data`);
});
afterAll(() => handle.close());

test("loads every row with its original id", async () => {
  const { db } = handle;
  expect(await db.select({ n: count() }).from(restaurants)).toEqual([{ n: 120 }]);
  expect(await db.select({ n: count() }).from(dishes)).toEqual([{ n: 3000 }]);
  const [d1] = await db.select().from(dishes).where(eq(dishes.id, "D0001"));
  expect(d1).toMatchObject({ restaurantId: "R001", name: "Mysore Masala Dosa", price: 343 });
});

test("seeding again restores changed rows without duplicating them", async () => {
  const { db } = handle;
  await db.update(dishes).set({ price: 1 }).where(eq(dishes.id, "D0001"));
  await seed(db, `${REPO_ROOT}data`);
  const [d1] = await db.select().from(dishes).where(eq(dishes.id, "D0001"));
  expect(d1!.price).toBe(343);
  expect(await db.select({ n: count() }).from(dishes)).toEqual([{ n: 3000 }]);
});

test("every fish dish carries the inferred fish allergen, and nothing else does", async () => {
  const rows = await handle.db.select({ name: dishes.name }).from(dishes)
    .where(sql`'fish' = any(${dishes.inferredAllergens})`);
  expect(rows).toHaveLength(93);
  expect(rows.every((r) => r.name.startsWith("Fish Fry"))).toBe(true);
});
