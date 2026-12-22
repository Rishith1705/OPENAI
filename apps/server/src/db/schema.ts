import { sql } from "drizzle-orm";
import {
  boolean, check, doublePrecision, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uuid,
} from "drizzle-orm/pg-core";

export const dietEnum = pgEnum("diet", ["veg", "jain", "eggetarian", "nonveg"]);
export const vegTypeEnum = pgEnum("veg_type", ["veg", "egg", "nonveg"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Stored lower-cased. Null for eval users, who can only use their token. */
  email: text("email").unique(),
  passwordHash: text("password_hash"),
  name: text("name").notNull(),
  isEval: boolean("is_eval").notNull().default(false),
  createdAt: createdAt(),
});

export const profiles = pgTable("profiles", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  diet: dietEnum("diet").notNull(),
  allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
  /** Default budget per order in rupees. */
  budget: integer("budget"),
  addressLine: text("address_line").notNull(),
  city: text("city").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
}, (t) => [check("profiles_budget_positive", sql`${t.budget} is null or ${t.budget} > 0`)]);

export const restaurants = pgTable("restaurants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  cuisine: text("cuisine").notNull(),
  /** UNTRUSTED: some rows contain prompt injections. Never send this to a model. */
  description: text("description").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  rating: doublePrecision("rating").notNull(),
  openHours: text("open_hours").notNull(),
  /** Source of truth for whether orders are accepted; openHours is display only. */
  isOpen: boolean("is_open").notNull(),
  priceBand: integer("price_band").notNull(),
}, (t) => [index("restaurants_city_cuisine_idx").on(t.city, t.cuisine)]);

export const dishes = pgTable("dishes", {
  id: text("id").primaryKey(),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  name: text("name").notNull(),
  vegType: vegTypeEnum("veg_type").notNull(),
  jainFriendly: boolean("jain_friendly").notNull(),
  spiceLevel: integer("spice_level").notNull(),
  /** Exactly as labelled in the dataset. */
  allergens: text("allergens").array().notNull(),
  /** Allergens the dataset leaves unlabelled, inferred from the dish name (e.g. fish). */
  inferredAllergens: text("inferred_allergens").array().notNull(),
  price: integer("price").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  rating: doublePrecision("rating").notNull(),
}, (t) => [index("dishes_restaurant_idx").on(t.restaurantId), index("dishes_price_idx").on(t.price)]);

/** One active cart per user, holding dishes from a single restaurant. */
export const carts = pgTable("carts", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  /** Bumped on every change, so a confirmation for an older cart stops working. */
  version: integer("version").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const cartItems = pgTable("cart_items", {
  userId: uuid("user_id").notNull().references(() => carts.userId, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  quantity: integer("quantity").notNull(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.dishId] }),
  check("cart_items_quantity_positive", sql`${t.quantity} > 0`),
]);

export type OrderLine = { dishId: string; name: string; quantity: number; unitPrice: number };

/** A preview_order result. Its id is the confirmation id that place_order needs. */
export const confirmations = pgTable("confirmations", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  cartVersion: integer("cart_version").notNull(),
  lines: jsonb("lines").$type<OrderLine[]>().notNull(),
  total: integer("total").notNull(),
  addressLine: text("address_line").notNull(),
  /** Set when the total is above the re-confirmation limit and the user has not agreed twice yet. */
  needsReconfirm: boolean("needs_reconfirm").notNull(),
  createdAt: createdAt(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
}, (t) => [index("confirmations_user_idx").on(t.userId)]);

/**
 * Status is not stored: it is derived from placedAt, prepMinutes, travelMinutes and cancelledAt,
 * so an order keeps progressing even if the server restarts.
 */
export const orders = pgTable("orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  /** Unique: one confirmation can create at most one order. */
  confirmationId: uuid("confirmation_id").notNull().unique().references(() => confirmations.id),
  lines: jsonb("lines").$type<OrderLine[]>().notNull(),
  total: integer("total").notNull(),
  addressLine: text("address_line").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  travelMinutes: integer("travel_minutes").notNull(),
  placedAt: timestamp("placed_at", { withTimezone: true }).notNull().defaultNow(),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
}, (t) => [index("orders_user_placed_idx").on(t.userId, t.placedAt)]);

export type DishCard = {
  id: string; name: string; price: number; rating: number; spice: number; vegType: string; eta: number; restaurant: string;
};
/** What the user sees of one tool call. */
export type ToolNote = { name: string; summary: string; ok: boolean; dishes?: DishCard[]; hidden?: { allergen: number; diet: number } };

export type ChatEntry =
  | { kind: "user"; text: string }
  | { kind: "assistant"; text: string; tools: ToolNote[] }
  | { kind: "preview"; preview: Record<string, unknown>; second: boolean }
  | { kind: "order"; order: Record<string, unknown> };

/** Genie's memory of the current chat. It is kept on the server so a client cannot forge a confirmation. */
export const conversations = pgTable("conversations", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  /** Messages exactly as the model needs them back. */
  messages: jsonb("messages").$type<unknown[]>().notNull().default([]),
  /** What the user saw. */
  log: jsonb("log").$type<ChatEntry[]>().notNull().default([]),
  needs: jsonb("needs").$type<{ diet?: "veg" | "jain" | "eggetarian" | "nonveg"; allergens: string[] }>().notNull().default({ allergens: [] }),
  /** The most the user said they want to spend on the current order, in rupees. */
  spendLimit: integer("spend_limit"),
  /** The cart as Genie last left it. A different version now means a person changed it. */
  cartVersion: integer("cart_version"),
  /** The preview the user has been shown and can say yes to. */
  pendingConfirmationId: uuid("pending_confirmation_id"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** A shared link that lets friends add dishes to the host's cart. */
export const groupCarts = pgTable("group_carts", {
  code: text("code").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [index("group_carts_user_idx").on(t.userId)]);

export const groupItems = pgTable("group_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().references(() => groupCarts.code, { onDelete: "cascade" }),
  guestName: text("guest_name").notNull(),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  quantity: integer("quantity").notNull(),
  createdAt: createdAt(),
}, (t) => [index("group_items_code_idx").on(t.code)]);
