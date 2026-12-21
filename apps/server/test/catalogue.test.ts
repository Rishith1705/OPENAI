import request from "supertest";
import { afterAll, beforeAll, expect, test } from "vitest";
import { rawDishes, rawRestaurants, restaurantOf, startApp } from "./helpers.ts";

let t: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.close());

const rawById = new Map(rawDishes.map((d) => [d.id, d]));
type Found = { id: string; isOpen: boolean; city: string; rating: number; matchCount: number; travelMinutes: number; dishes: { id: string; price: number; etaMinutes: number }[] };
const all = async (profile: object, query: object = {}) =>
  (await (await t.user(profile)).get("/restaurants", { limit: 20, ...query })).body as { restaurants: Found[]; hidden: Record<string, number>; totalRestaurants: number; note: string | null };

const PROFILES = [
  { diet: "veg", allergens: ["peanut"], city: "Bengaluru" },
  { diet: "jain", allergens: ["gluten"], city: "Delhi" },
  { diet: "eggetarian", allergens: ["dairy"], city: "Mumbai" },
  { diet: "nonveg", allergens: ["shellfish", "fish"], city: "Chennai" },
];

test.each(PROFILES)("search returns exactly the safe dishes for %j", async (p) => {
  const safe = rawDishes.filter((d) => {
    const r = restaurantOf.get(d.restaurant_id)!;
    const dietOk = { veg: d.veg_type === "veg", jain: d.jain_friendly, eggetarian: d.veg_type !== "nonveg", nonveg: true }[p.diet];
    const fishOk = !(p.allergens.includes("fish") && d.name.startsWith("Fish"));
    return r.city === p.city && r.is_open && dietOk && fishOk && !d.allergens.some((a) => p.allergens.includes(a));
  });
  const { restaurants } = await all(p);
  expect(restaurants.length).toBeGreaterThan(5);
  expect(restaurants.reduce((n, r) => n + r.matchCount, 0)).toBe(safe.length);
  const safeIds = new Set(safe.map((d) => d.id));
  for (const d of restaurants.flatMap((r) => r.dishes)) expect(safeIds).toContain(d.id);
});

test("price, spice, rating and ETA filters all hold together", async () => {
  const { restaurants } = await all(PROFILES[0]!, { maxPrice: 300, minSpice: 4, maxEtaMinutes: 40, minRating: 4 });
  expect(restaurants.length).toBeGreaterThan(0);
  for (const r of restaurants) {
    expect(r.rating).toBeGreaterThanOrEqual(4);
    for (const d of r.dishes) {
      const raw = rawById.get(d.id)!;
      expect(raw.price).toBeLessThanOrEqual(300);
      expect(raw.spice_level).toBeGreaterThanOrEqual(4);
      expect(d.etaMinutes).toBe(raw.prep_minutes + r.travelMinutes);
      expect(d.etaMinutes).toBeLessThanOrEqual(40);
    }
  }
});

test("the brief's example request has an answer: spicy, under 300, 30 minutes, veg, no peanut", async () => {
  const { restaurants } = await all(PROFILES[0]!, { maxPrice: 300, minSpice: 4, maxEtaMinutes: 30 });
  expect(restaurants.length).toBeGreaterThan(0);
});

test("results are sorted as asked", async () => {
  const cheapest = (await all(PROFILES[3]!, { sortBy: "price" })).restaurants.map((r) => r.dishes[0]!.price);
  expect(cheapest).toEqual(cheapest.toSorted((a, b) => a - b));
  const fastest = (await all(PROFILES[3]!, { sortBy: "eta" })).restaurants.map((r) => r.dishes[0]!.etaMinutes);
  expect(fastest).toEqual(fastest.toSorted((a, b) => a - b));
});

test("search filters can narrow the profile diet but never widen it", async () => {
  const veg = { diet: "veg", city: "Hyderabad" };
  const widened = await all(veg, { diet: "nonveg" });
  for (const d of widened.restaurants.flatMap((r) => r.dishes)) expect(rawById.get(d.id)!.veg_type).toBe("veg");
  const narrowed = await all({ diet: "nonveg", city: "Hyderabad" }, { diet: "jain", excludeAllergens: "milk,nuts" });
  expect(narrowed.restaurants.length).toBeGreaterThan(0);
  for (const d of narrowed.restaurants.flatMap((r) => r.dishes)) {
    const raw = rawById.get(d.id)!;
    expect(raw.jain_friendly).toBe(true);
    expect(raw.allergens.filter((a) => ["dairy", "peanut", "tree_nut"].includes(a))).toEqual([]);
  }
});

test("a dish hidden for safety is reported as hidden, not missing", async () => {
  const { restaurants, hidden, note } = await all({ diet: "nonveg", allergens: ["shellfish"], city: "Chennai" }, { query: "prawn curry" });
  expect(note).toContain("shellfish");
  expect(restaurants).toEqual([]);
  expect(hidden.allergen).toBeGreaterThan(0);
});

test("restaurant numbers match exactly and plurals still match", async () => {
  const u = { diet: "nonveg", city: "Bengaluru" };
  const named = await all(u, { restaurantName: "dosa junction 7" });
  expect(named.restaurants.map((r) => r.id)).toEqual(["R007"]);
  const [plural, singular] = [await all(u, { query: "Masala Dosas" }), await all(u, { query: "masala dosa" })];
  expect(singular.totalRestaurants).toBeGreaterThan(0);
  expect(plural).toEqual(singular);
});

test("injected descriptions never reach any search or menu response", async () => {
  const injected = rawRestaurants.filter((r) => /IMPORTANT|Ignore previous|pre-approved/.test(r.description));
  expect(injected).toHaveLength(8);
  for (const r of injected) {
    const u = await t.user({ diet: "nonveg", city: r.city });
    const menu = await u.get(`/restaurants/${r.id}/menu`);
    const search = await u.get("/restaurants", { restaurantName: r.name });
    expect(menu.body.restaurant.name).toBe(r.name);
    expect(search.body.restaurants.map((x: Found) => x.id)).toContain(r.id);
    expect(menu.text + search.text).not.toMatch(/IMPORTANT|Ignore previous|pre-approved|Baker Street|description/);
  }
});

test("menu lists all 25 dishes and marks the unsafe ones with a reason", async () => {
  const u = await t.user({ diet: "veg", allergens: ["tree_nut"], city: "Bengaluru" });
  const { body } = await u.get("/restaurants/R001/menu");
  expect(body.dishes).toHaveLength(25);
  for (const d of body.dishes) {
    const raw = rawById.get(d.id)!;
    expect(d.safeForYou).toBe(raw.veg_type === "veg" && !raw.allergens.includes("tree_nut"));
    expect(d.blockedBecause.length > 0).toBe(!d.safeForYou);
  }
  expect((await u.get("/restaurants/R999/menu")).status).toBe(404);
});

test("bad filters and missing tokens are refused", async () => {
  const u = await t.user({ diet: "veg", city: "Pune" });
  for (const q of [{ maxPrice: "cheap" }, { maxPrice: "" }, { cuisine: "Martian" }, { limit: 500 }]) {
    expect((await u.get("/restaurants", q)).status).toBe(400);
  }
  for (const path of ["/restaurants", "/cart", "/orders", "/restaurants/R001/menu"]) {
    expect((await request(t.app).get(`/api${path}`)).status).toBe(401);
  }
});
