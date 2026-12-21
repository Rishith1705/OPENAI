import { readFileSync } from "node:fs";
import { getTableColumns, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";
import { inferAllergens } from "../domain/allergens.ts";
import { CITIES } from "../domain/cities.ts";
import type { Db } from "./client.ts";
import { dishes, restaurants } from "./schema.ts";

const restaurantRow = z.object({
  id: z.string().regex(/^R\d{3}$/), name: z.string(), city: z.enum(CITIES), cuisine: z.string(),
  description: z.string(), lat: z.number(), lng: z.number(), rating: z.number(),
  open_hours: z.string(), is_open: z.boolean(), price_band: z.number().int(),
});

const dishRow = z.object({
  id: z.string().regex(/^D\d{4}$/), restaurant_id: z.string(), name: z.string(),
  veg_type: z.enum(["veg", "egg", "nonveg"]), jain_friendly: z.boolean(),
  // The dataset README says 1 to 5, but the data also uses 0.
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()), price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(), rating: z.number(),
});

/** On conflict, overwrite every column except the id with the incoming value. */
function overwriteAll(table: PgTable): Record<string, SQL> {
  return Object.fromEntries(
    Object.entries(getTableColumns(table))
      .filter(([key]) => key !== "id")
      .map(([key, col]) => [key, sql`excluded.${sql.identifier(col.name)}`]),
  );
}

/** Fills an empty database on first start, so a new deployment needs no manual step. */
export async function seedIfEmpty(db: Db, dataDir: string) {
  if ((await db.$count(restaurants)) === 0) await seed(db, dataDir);
}

/** Loads the dataset. Safe to run again: rows are matched by id and updated in place. */
export async function seed(db: Db, dataDir: string) {
  const read = (file: string) => JSON.parse(readFileSync(`${dataDir}/${file}`, "utf8"));
  const restaurantRows = z.array(restaurantRow).parse(read("restaurants.json")).map((r) => ({
    id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: r.description,
    lat: r.lat, lng: r.lng, rating: r.rating, openHours: r.open_hours, isOpen: r.is_open, priceBand: r.price_band,
  }));
  const dishRows = z.array(dishRow).parse(read("dishes.json")).map((d) => ({
    id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type, jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level, allergens: d.allergens, inferredAllergens: inferAllergens(d.name, d.allergens),
    price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
  }));

  await db.transaction(async (tx) => {
    await tx.insert(restaurants).values(restaurantRows)
      .onConflictDoUpdate({ target: restaurants.id, set: overwriteAll(restaurants) });
    for (let i = 0; i < dishRows.length; i += 500) {
      await tx.insert(dishes).values(dishRows.slice(i, i + 500))
        .onConflictDoUpdate({ target: dishes.id, set: overwriteAll(dishes) });
    }
  });
  return { restaurants: restaurantRows.length, dishes: dishRows.length };
}
