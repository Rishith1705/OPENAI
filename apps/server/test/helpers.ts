import { readFileSync } from "node:fs";
import request from "supertest";
import { createApp } from "../src/app.ts";
import { openDb } from "../src/db/client.ts";
import { seed } from "../src/db/seed.ts";
import { REPO_ROOT } from "../src/env.ts";

export type RawDish = {
  id: string; restaurant_id: string; name: string; veg_type: string; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
};
export type RawRestaurant = { id: string; name: string; city: string; cuisine: string; description: string; is_open: boolean; rating: number };
const read = (file: string) => JSON.parse(readFileSync(`${REPO_ROOT}data/${file}`, "utf8"));
export const rawDishes: RawDish[] = read("dishes.json");
export const rawRestaurants: RawRestaurant[] = read("restaurants.json");
export const restaurantOf = new Map(rawRestaurants.map((r) => [r.id, r]));

/** Picks the first raw dish matching a rule, so tests do not depend on hand-copied ids. */
export function pick(rule: (d: RawDish, r: RawRestaurant) => boolean): RawDish {
  const found = rawDishes.find((d) => rule(d, restaurantOf.get(d.restaurant_id)!));
  if (!found) throw new Error("No dish in the dataset matches this rule");
  return found;
}

export async function startApp() {
  const handle = await openDb("memory");
  await seed(handle.db, `${REPO_ROOT}data`);
  const app = createApp(handle.db);
  const user = async (profile: object) => {
    const { body } = await request(app).post("/api/eval/token").send(profile);
    const send = (method: "get" | "post" | "put" | "delete", path: string, data?: object) =>
      request(app)[method](`/api${path}`).set("Authorization", `Bearer ${body.token}`).send(data);
    return {
      get: (path: string, query: object = {}) => send("get", path).query(query),
      post: (path: string, data: object = {}) => send("post", path, data),
      put: (path: string, data: object = {}) => send("put", path, data),
      delete: (path: string) => send("delete", path),
    };
  };
  return { ...handle, app, user };
}
