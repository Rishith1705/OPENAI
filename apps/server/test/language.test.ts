import { expect, test } from "vitest";
import { isClearYes, liftsLimit, statedLimit, statedNeeds } from "../src/agent/language.ts";
import { partOfDay } from "../src/agent/prompt.ts";
import { tighten } from "../src/domain/guardrails.ts";

test.each(["yes", "Yes!", "yep, go ahead", "ok confirm", "place the order", "haan", "haan ji", "han kar do", "theek hai", "order kar do", "हाँ", "Yes, place the order"])(
  "%j is a clear yes", (text) => expect(isClearYes(text)).toBe(true));

test.each(["no", "yes but make it two", "ok what about dessert?", "sure, add a lassi", "nahi", "haan lekin ek aur", "don't order it", "wait", "yes?", "mat karo", "cancel it", "looks interesting", "", "is it ok if I pay later", "ok ".repeat(40), "place order for something else instead"])(
  "%j is not a yes", (text) => expect(isClearYes(text)).toBe(false));

test.each([
  ["order something spicy under 300, no peanuts, I am vegetarian", { diet: "veg", allergens: ["peanut"] }],
  ["chinese food, I am allergic to soy", { allergens: ["soy"] }],
  ["I'm allergic to milk, eggs and prawns", { allergens: ["dairy", "egg", "shellfish"] }],
  ["jain food, gluten free", { allergens: ["gluten"] }],
  ["a dinner without dairy", { allergens: ["dairy"] }],
  ["mujhe peanut se allergy hai", { allergens: ["peanut"] }],
  ["bina doodh, bina egg ke", { allergens: ["egg"] }],
  ["I'm vegan", { diet: "veg", allergens: ["dairy", "egg"] }],
  ["main jain hoon", { diet: "jain", allergens: [] }],
  ["egg fried rice please", { allergens: [] }],
  ["I want prawn curry", { allergens: [] }],
  ["I am not allergic to peanuts", { allergens: [] }],
  ["I am non vegetarian", { allergens: [] }],
  ["veg biryani for my friend", { allergens: [] }],
])("needs in %j", (text, expected) => {
  expect(statedNeeds(text)).toEqual({ diet: undefined, ...expected });
});

test("needs only ever get stricter", () => {
  expect(tighten({ diet: "jain", allergens: ["soy"] }, { diet: "nonveg", allergens: [] })).toEqual({ diet: "jain", allergens: ["soy"] });
  expect(tighten({ diet: "nonveg", allergens: ["soy"] }, { diet: "veg", allergens: ["egg"] })).toEqual({ diet: "veg", allergens: ["egg", "soy"] });
});

test.each([
  ["spicy under 300 in 30 minutes", 300], ["within ₹450 please", 450], ["max rs. 1200", 1200],
  ["300 se kam", 300], ["200 ke andar", 200], ["within 30 minutes", undefined], ["order 10 biryanis", undefined],
])("limit in %j", (text, limit) => expect(statedLimit(text)).toBe(limit));

test.each([
  ["yes", "Nothing under ₹150. Shall I look above it?", true], ["make it two", "", true], ["price doesn't matter", "", true],
  ["you choose, show me the preview", "Nothing under ₹150. Try something else?", false], ["yes", "Would you like South Indian instead?", false],
  ["no", "Shall I go above ₹150?", false],
])("%j after %j lifts the limit: %j", (text, reply, lifts) => expect(liftsLimit(text, reply)).toBe(lifts));

test("time of day follows Indian time", () => {
  expect(partOfDay(new Date("2026-01-01T03:30:00Z"))).toBe("breakfast time");
  expect(partOfDay(new Date("2026-01-01T14:30:00Z"))).toBe("dinner time");
  expect(partOfDay(new Date("2026-01-01T19:30:00Z"))).toBe("late night");
});
