import { z } from "zod";
import { ORDER_STAGES } from "../domain/delivery.ts";

const diet = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
const named = z.object({ id: z.string(), name: z.string() });
const rupees = z.number().int().describe("Rupees");

const restaurant = z.object({
  id: z.string(), name: z.string(), city: z.string(), cuisine: z.string(), rating: z.number(),
  price_band: z.number().int(), is_open: z.boolean(), open_hours: z.string(),
  delivers_to_you: z.boolean(), travel_minutes: z.number().int().nullable(),
});
const dish = z.object({
  id: z.string().describe("Use this id with add_to_cart. Names repeat within a restaurant."),
  name: z.string(), price: rupees, veg_type: z.enum(["veg", "egg", "nonveg"]), jain_friendly: z.boolean(),
  spice_level: z.number().int().describe("0 (none) to 5 (hottest)"), allergens: z.array(z.string()),
  rating: z.number(), prep_minutes: z.number().int(),
  eta_minutes: z.number().int().nullable().describe("Preparation plus travel to the user"),
});

export const searchOutput = {
  city: z.string(),
  applied_profile: z.object({
    diet, allergens: z.array(z.string()), budget: rupees.nullable(),
    unverifiable_allergens: z.array(z.string()).describe("Allergens the menu data cannot confirm. Warn the user."),
  }),
  total_restaurants: z.number().int(),
  restaurants: z.array(restaurant.extend({ match_count: z.number().int(), dishes: z.array(dish).describe("Up to 5 best matches") })),
  hidden: z.object({ allergen: z.number().int(), diet: z.number().int(), closed_restaurant: z.number().int() })
    .describe("How many matching dishes were left out, and why"),
  note: z.string().nullable().describe("Why nothing was found, when the result is empty"),
};

export const menuOutput = {
  restaurant,
  dishes: z.array(dish.extend({ safe_for_you: z.boolean(), blocked_because: z.array(z.string()) })),
};

const line = z.object({ dish_id: z.string(), name: z.string(), quantity: z.number().int(), unit_price: rupees });
const cartLine = line.extend({ line_total: rupees });

export const cartOutput = {
  restaurant: named.nullable(), items: z.array(cartLine), total: rupees, eta_minutes: z.number().int().nullable(),
  budget: rupees.nullable(), over_budget: z.boolean(),
  needs_second_confirmation: z.boolean().describe("True above ₹2,000: place_order will ask for the user's agreement twice"),
};

const preview = {
  confirmation_id: z.string().describe("Pass to place_order, only after the user agrees to this preview"),
  expires_at: z.string(), restaurant: named, items: z.array(cartLine), total: rupees,
  eta_minutes: z.number().int(), deliver_to: z.string(), budget: rupees.nullable(), over_budget: z.boolean(),
};
export const previewOutput = { ...preview, needs_second_confirmation: z.boolean() };

export const orderOutput = {
  id: z.string(), status: z.enum([...ORDER_STAGES, "CANCELLED"]), restaurant: named, items: z.array(line), total: rupees,
  deliver_to: z.string(), placed_at: z.string(), eta_minutes: z.number().int(), cancelled_at: z.string().nullable(),
  timeline: z.array(z.object({ status: z.enum(ORDER_STAGES), at: z.string() })),
};

export const ordersOutput = { orders: z.array(z.object(orderOutput)) };

export const placeOutput = {
  placed: z.boolean().describe("False means nothing was ordered"),
  order: z.object(orderOutput).optional(),
  reason: z.literal("SECOND_CONFIRMATION_REQUIRED").optional(),
  message: z.string().optional(),
  ...z.object(preview).partial().shape,
};
