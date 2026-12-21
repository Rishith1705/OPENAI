import { expect, test } from "vitest";
import { normalizeAllergens, unverifiableAllergens } from "../src/domain/allergens.ts";
import { profileInput } from "../src/domain/profile.ts";

test.each([
  [["Peanuts", "peanut"], ["peanut"]],
  [["tree nuts", "Tree-Nut"], ["tree_nut"]],
  [["nuts"], ["peanut", "tree_nut"]],
  [["milk", "soya", "eggs", "prawns"], ["dairy", "egg", "shellfish", "soy"]],
  [["none", " "], []],
])("normalizes allergens %j", (input, expected) => {
  expect(normalizeAllergens(input)).toEqual(expected);
});

test("allergens we cannot check are kept and reported, not dropped", () => {
  expect(unverifiableAllergens(normalizeAllergens(["Sesame", "dairy"]))).toEqual(["sesame"]);
});

test("profile defaults to the city centre and accepts common spellings", () => {
  expect(profileInput.parse({ diet: "Non-Veg", city: "bangalore" })).toEqual({
    diet: "nonveg", allergens: [], budget: null, city: "Bengaluru",
    addressLine: "Bengaluru city centre", lat: 12.9716, lng: 77.5946,
  });
});

test.each([
  { diet: "vegan", city: "Pune" },
  { diet: "veg", city: "Kolkata" },
  { diet: "veg", city: "Pune", budget: -5 },
  { diet: "veg", city: "Pune", lat: 18.5 },
  { diet: "veg", city: "Pune", lat: 28.6, lng: 77.2 },
  { diet: "veg", city: "Pune", allergens: "peanut" },
])("rejects invalid profile %j", (input) => {
  expect(profileInput.safeParse(input).success).toBe(false);
});
