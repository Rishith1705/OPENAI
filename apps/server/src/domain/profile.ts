import { z } from "zod";
import type { profiles } from "../db/schema.ts";
import { normalizeAllergens, unverifiableAllergens } from "./allergens.ts";
import { CITIES, CITY_CENTRES, distanceKm, parseCity } from "./cities.ts";

const MAX_KM_FROM_CENTRE = 50;

const diet = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().toLowerCase().replace(/^non[-_ ]veg$/, "nonveg") : v),
  z.enum(["veg", "jain", "eggetarian", "nonveg"]),
);

const city = z.string().transform((value, ctx) => {
  const found = parseCity(value);
  if (found) return found;
  ctx.addIssue({ code: "custom", message: `Twiggy serves ${CITIES.join(", ")}` });
  return z.NEVER;
});

const allergens = z.array(z.string().max(40)).max(30).transform(normalizeAllergens);
const budget = z.number().int().positive().max(100_000);

export const profileInput = z.object({
  diet,
  allergens: allergens.default([]),
  budget: budget.nullish().transform((v) => v ?? null),
  city,
  addressLine: z.string().trim().min(1).max(300).optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
}).transform((p, ctx) => {
  const centre = CITY_CENTRES[p.city];
  if ((p.lat === undefined) !== (p.lng === undefined)) {
    ctx.addIssue({ code: "custom", path: ["lat"], message: "Give both lat and lng, or neither" });
    return z.NEVER;
  }
  const point = p.lat !== undefined && p.lng !== undefined ? { lat: p.lat, lng: p.lng } : centre;
  if (!(distanceKm(centre, point) <= MAX_KM_FROM_CENTRE)) {
    ctx.addIssue({ code: "custom", path: ["lat"], message: `That location is not in ${p.city}` });
    return z.NEVER;
  }
  return { ...p, ...point, addressLine: p.addressLine ?? `${p.city} city centre` };
});

export function profileView(p: typeof profiles.$inferSelect) {
  return {
    diet: p.diet, allergens: p.allergens, unverifiableAllergens: unverifiableAllergens(p.allergens),
    budget: p.budget, addressLine: p.addressLine, city: p.city, lat: p.lat, lng: p.lng,
  };
}
