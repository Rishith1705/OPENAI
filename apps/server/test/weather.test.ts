import { expect, test } from "vitest";
import { weatherIdea } from "../src/weather.ts";

test("weather changes the suggestion only when it matters", () => {
  expect(weatherIdea({ kind: "rain", celsius: 25 }, "Mumbai")).toContain("raining in Mumbai");
  expect(weatherIdea({ kind: "hot", celsius: 38 }, "Delhi")).toContain("38°C");
  expect(weatherIdea({ kind: "cold", celsius: 9 }, "Delhi")).toContain("warm");
  expect(weatherIdea({ kind: "mild", celsius: 25 }, "Pune")).toBeUndefined();
  expect(weatherIdea(null, "Pune")).toBeUndefined();
});
