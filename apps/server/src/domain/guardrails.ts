import type { dishes, profiles } from "../db/schema.ts";
import { KNOWN_ALLERGENS } from "./allergens.ts";

/**
 * Every safety rule lives here, in code. Search, cart, preview and place_order all call it,
 * so no prompt, model mistake or injected menu text can get around it.
 */

/** Orders above this many rupees need the user to confirm twice. */
export const RECONFIRM_ABOVE = 2000;

export type Diet = (typeof profiles.$inferSelect)["diet"];
type DishFacts = Pick<typeof dishes.$inferSelect, "name" | "vegType" | "jainFriendly" | "allergens" | "inferredAllergens">;
export type Needs = { diet: Diet; allergens: string[] };
export type Violation = { code: "ALLERGEN" | "DIET"; message: string };

function dietAllows(diet: Diet, dish: DishFacts): boolean {
  switch (diet) {
    case "nonveg": return true;
    case "eggetarian": return dish.vegType !== "nonveg";
    case "veg": return dish.vegType === "veg";
    case "jain": return dish.vegType === "veg" && dish.jainFriendly;
  }
}

export const dishAllergens = (dish: DishFacts) => [...dish.allergens, ...dish.inferredAllergens];

const STRICTEST_FIRST: Diet[] = ["jain", "veg", "eggetarian", "nonveg"];

/** Combines two sets of needs so the result is at least as strict as both. It can never relax either one. */
export function tighten(a: Needs, b: Partial<Needs>): Needs {
  return {
    diet: STRICTEST_FIRST.find((d) => d === a.diet || d === b.diet)!,
    allergens: [...new Set([...a.allergens, ...(b.allergens ?? [])])].sort(),
  };
}

/** Reasons this dish is unsafe for someone with these needs. Empty means it is allowed. */
export function violations(dish: DishFacts, needs: Needs): Violation[] {
  const found: Violation[] = [];
  const present = dishAllergens(dish);
  const name = dish.name.toLowerCase();
  for (const allergen of needs.allergens) {
    // The data has no label for unusual allergens, so the dish name is the only evidence we have.
    const unlabelled = !(KNOWN_ALLERGENS as readonly string[]).includes(allergen);
    if (present.includes(allergen) || (unlabelled && name.includes(allergen.replaceAll("_", " ")))) {
      found.push({ code: "ALLERGEN", message: `${dish.name} contains ${allergen.replaceAll("_", " ")}` });
    }
  }
  if (!dietAllows(needs.diet, dish)) {
    found.push({ code: "DIET", message: `${dish.name} does not fit a ${needs.diet} diet` });
  }
  return found;
}
