import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AuthedUser } from "../auth/middleware.ts";
import type { Db } from "../db/client.ts";
import { dishes, restaurants } from "../db/schema.ts";
import { normalizeAllergens, unverifiableAllergens } from "../domain/allergens.ts";
import { travelMinutes } from "../domain/delivery.ts";
import { dishAllergens, violations } from "../domain/guardrails.ts";
import { AppError } from "../errors.ts";

export const CUISINES = [
  "South Indian", "Chinese", "Street Food", "Healthy", "North Indian", "Seafood", "Biryani", "Desserts",
] as const;

export const searchFilters = z.object({
  query: z.string().max(100).optional().describe("Words in the dish name, e.g. 'paneer biryani'"),
  restaurantName: z.string().max(100).optional().describe("Part of a restaurant's name"),
  cuisine: z.enum(CUISINES).optional(),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional()
    .describe("Narrow results further than the profile diet. It can never widen them."),
  excludeAllergens: z.array(z.string().max(40)).max(30).optional()
    .describe("Extra allergens to avoid, on top of the profile's"),
  maxPrice: z.number().positive().optional().describe("Highest dish price in rupees"),
  minRating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating"),
  maxEtaMinutes: z.number().positive().optional().describe("Longest delivery time, preparation plus travel"),
  minSpice: z.number().int().min(0).max(5).optional(),
  maxSpice: z.number().int().min(0).max(5).optional(),
  sortBy: z.enum(["rating", "price", "eta"]).default("rating"),
  limit: z.number().int().min(1).max(20).default(8).describe("Most restaurants to return"),
});
export type SearchFilters = z.output<typeof searchFilters>;

type Restaurant = typeof restaurants.$inferSelect;
type Dish = typeof dishes.$inferSelect;

/** Leaves out the description on purpose: it is untrusted text that may carry prompt injections. */
export function restaurantView(r: Restaurant, user: AuthedUser) {
  return {
    id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, rating: r.rating, priceBand: r.priceBand,
    isOpen: r.isOpen, openHours: r.openHours, deliversToYou: r.city === user.profile.city,
    travelMinutes: r.city === user.profile.city ? travelMinutes(r, user.profile) : null,
  };
}

function dishView(d: Dish, travel: number | null) {
  return {
    id: d.id, name: d.name, price: d.price, vegType: d.vegType, jainFriendly: d.jainFriendly,
    spiceLevel: d.spiceLevel, allergens: dishAllergens(d), rating: d.rating, prepMinutes: d.prepMinutes,
    etaMinutes: travel === null ? null : d.prepMinutes + travel,
  };
}

const words = (text: string) =>
  text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
/** Words match from their start. Numbers must match whole, so "Dosa Junction 7" is not "Dosa Junction 75". */
function hasAllWords(text: string, needles: string[]) {
  const present = words(text);
  return needles.every((n) => present.some((w) => (/^\d+$/.test(n) ? w === n : w.startsWith(n))));
}

const DISHES_PER_RESTAURANT = 5;

/** States why a search came back empty, so that an agent does not have to guess. */
function whyNothing(hidden: { allergen: number; diet: number; closedRestaurant: number }, blockedBy: string[], city: string) {
  const reasons = [
    hidden.allergen && `${hidden.allergen} contain an allergen the user avoids (${blockedBy.join(", ").replaceAll("_", " ") || "by name"})`,
    hidden.diet && `${hidden.diet} do not fit the diet`,
    hidden.closedRestaurant && `${hidden.closedRestaurant} are at closed restaurants`,
  ].filter(Boolean);
  return reasons.length
    ? `Matching dishes exist in ${city} but none can be ordered: ${reasons.join("; ")}. Tell the user this reason.`
    : `No dish in ${city} matches these filters.`;
}

/** Finds dishes the user can safely order in their city, grouped by restaurant. */
export async function searchRestaurants(db: Db, user: AuthedUser, f: SearchFilters) {
  const extraAllergens = normalizeAllergens(f.excludeAllergens ?? []);
  const allAvoided = new Set([...user.profile.allergens, ...extraAllergens]);
  const queryWords = words(f.query ?? "");
  const nameWords = words(f.restaurantName ?? "");
  // A city has about 500 dishes, so filtering here keeps the safety rules in one place at little cost.
  const rows = await db.select().from(dishes)
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(restaurants.city, user.profile.city));

  type Match = ReturnType<typeof dishView>;
  const groups = new Map<string, { restaurant: Restaurant; matches: Match[] }>();
  // Lets the agent say why something is missing instead of claiming it does not exist.
  const hidden = { allergen: 0, diet: 0, closedRestaurant: 0 };
  const blockedBy = new Set<string>();

  for (const { dishes: d, restaurants: r } of rows) {
    const eta = d.prepMinutes + travelMinutes(r, user.profile);
    const wanted =
      hasAllWords(d.name, queryWords) && hasAllWords(r.name, nameWords) &&
      (!f.cuisine || r.cuisine === f.cuisine) &&
      (f.maxPrice === undefined || d.price <= f.maxPrice) &&
      (f.minRating === undefined || r.rating >= f.minRating) &&
      (f.maxEtaMinutes === undefined || eta <= f.maxEtaMinutes) &&
      (f.minSpice === undefined || d.spiceLevel >= f.minSpice) &&
      (f.maxSpice === undefined || d.spiceLevel <= f.maxSpice);
    if (!wanted) continue;

    const problems = [
      ...violations(d, user.profile),
      ...violations(d, { diet: f.diet ?? "nonveg", allergens: extraAllergens }),
    ];
    if (problems.some((p) => p.code === "ALLERGEN")) {
      hidden.allergen++;
      dishAllergens(d).filter((a) => allAvoided.has(a)).forEach((a) => blockedBy.add(a));
    }
    else if (problems.length) hidden.diet++;
    else if (!r.isOpen) hidden.closedRestaurant++;
    else {
      const group = groups.get(r.id) ?? { restaurant: r, matches: [] };
      group.matches.push(dishView(d, travelMinutes(r, user.profile)));
      groups.set(r.id, group);
    }
  }

  const rank = (m: Match) => (f.sortBy === "price" ? m.price : f.sortBy === "eta" ? m.etaMinutes! : -m.rating);
  const results = [...groups.values()].map(({ restaurant, matches }) => {
    matches.sort((a, b) => rank(a) - rank(b) || a.price - b.price || a.id.localeCompare(b.id));
    return { ...restaurantView(restaurant, user), matchCount: matches.length, dishes: matches.slice(0, DISHES_PER_RESTAURANT) };
  });
  const groupRank = (g: (typeof results)[number]) => (f.sortBy === "rating" ? -g.rating : rank(g.dishes[0]!));
  results.sort((a, b) => groupRank(a) - groupRank(b) || a.id.localeCompare(b.id));
  const { city, diet, allergens, budget } = user.profile;
  return {
    city, appliedProfile: { diet, allergens, budget, unverifiableAllergens: unverifiableAllergens(allergens) },
    totalRestaurants: results.length, restaurants: results.slice(0, f.limit), hidden,
    note: results.length ? null : whyNothing(hidden, [...blockedBy], city),
  };
}

/** The full menu. Dishes the user must not have stay visible but are marked, with the reason. */
export async function getMenu(db: Db, user: AuthedUser, restaurantId: string) {
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId));
  if (!restaurant) throw new AppError(404, "RESTAURANT_NOT_FOUND", `There is no restaurant ${restaurantId}`);
  const view = restaurantView(restaurant, user);
  const rows = await db.select().from(dishes).where(eq(dishes.restaurantId, restaurantId)).orderBy(dishes.id);
  return {
    restaurant: view,
    dishes: rows.map((d) => {
      const blockedBecause = violations(d, user.profile).map((v) => v.message);
      return { ...dishView(d, view.travelMinutes), safeForYou: blockedBecause.length === 0, blockedBecause };
    }),
  };
}
