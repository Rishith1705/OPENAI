/** Allergens we can check: the seven labelled in the dataset, plus fish, inferred from dish names. */
export const KNOWN_ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish", "fish"] as const;

const ALIASES = new Map<string, string[]>([
  ["milk", ["dairy"]], ["lactose", ["dairy"]], ["cheese", ["dairy"]], ["paneer", ["dairy"]],
  ["wheat", ["gluten"]], ["soya", ["soy"]], ["soybean", ["soy"]], ["groundnut", ["peanut"]],
  // "nut" alone is ambiguous, so take the safe reading and avoid both kinds.
  ["nut", ["peanut", "tree_nut"]],
  ["cashew", ["tree_nut"]], ["almond", ["tree_nut"]], ["walnut", ["tree_nut"]], ["pistachio", ["tree_nut"]],
  ["prawn", ["shellfish"]], ["shrimp", ["shellfish"]], ["crab", ["shellfish"]], ["crustacean", ["shellfish"]],
  ["seafood", ["shellfish", "fish"]],
]);

const isKnown = (a: string) => (KNOWN_ALLERGENS as readonly string[]).includes(a);

/** Maps user wording ("Peanuts", "tree nuts", "milk") to our allergen keys. Unknown words are kept as given. */
export function normalizeAllergens(input: string[]): string[] {
  const out = new Set<string>();
  for (const raw of input) {
    const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (!key || key === "none") continue;
    const candidates = [key, key.replace(/s$/, "")];
    const known = candidates.find(isKnown);
    const mapped = known ? [known] : candidates.map((c) => ALIASES.get(c)).find(Boolean);
    for (const allergen of mapped ?? [key]) out.add(allergen);
  }
  return [...out].sort();
}

/** Allergens the menu data cannot vouch for. The user must be told we cannot check these. */
export const unverifiableAllergens = (allergens: string[]) => allergens.filter((a) => !isKnown(a));

/** Allergens evident from the dish name but missing from its labels. */
export function inferAllergens(dishName: string, labelled: string[]): string[] {
  return /\bfish\b/i.test(dishName) && !labelled.includes("fish") ? ["fish"] : [];
}
