import { and, eq, sql } from "drizzle-orm";
import type { AuthedUser } from "../auth/middleware.ts";
import type { Db } from "../db/client.ts";
import { cartItems, carts, dishes, profiles, restaurants } from "../db/schema.ts";
import { travelMinutes } from "../domain/delivery.ts";
import { RECONFIRM_ABOVE, tighten, violations } from "../domain/guardrails.ts";
import { AppError } from "../errors.ts";

export const MAX_QUANTITY = 50;

type Restaurant = typeof restaurants.$inferSelect;
type Dish = typeof dishes.$inferSelect;
type Profile = typeof profiles.$inferSelect;

/** Invalidates earlier previews by moving the cart to a new version. */
export const bumpCart = (tx: Db, userId: string, set: { restaurantId?: string | null } = {}) =>
  tx.update(carts).set({ ...set, version: sql`${carts.version} + 1`, updatedAt: new Date() }).where(eq(carts.userId, userId));

/** Locks the cart row so that changes and orders by one user happen one at a time. */
export async function lockCart(tx: Db, user: AuthedUser) {
  const userId = user.id;
  const [cart] = await tx.select().from(carts).where(eq(carts.userId, userId)).for("update");
  // Read after taking the lock: the profile may have changed since the request was authenticated.
  const [profile] = await tx.select().from(profiles).where(eq(profiles.userId, userId));
  return { cart: cart!, profile: { ...profile!, ...tighten(profile!, user.extraNeeds ?? {}) } };
}

/** The single gate for putting a dish in a cart or ordering it. */
export function assertOrderable(dish: Dish, restaurant: Restaurant, profile: Profile) {
  const [problem] = violations(dish, profile);
  if (problem) {
    const code = problem.code === "ALLERGEN" ? "ALLERGEN_BLOCKED" : "DIET_BLOCKED";
    throw new AppError(422, code, `${problem.message}, so it cannot be ordered with this profile`);
  }
  if (!restaurant.isOpen) {
    throw new AppError(409, "RESTAURANT_CLOSED", `${restaurant.name} is closed and is not taking orders`);
  }
  if (restaurant.city !== profile.city) {
    throw new AppError(422, "OUT_OF_DELIVERY_AREA", `${restaurant.name} is in ${restaurant.city} and does not deliver to ${profile.city}`);
  }
}

export async function loadCartLines(tx: Db, userId: string) {
  return tx.select({ dish: dishes, restaurant: restaurants, quantity: cartItems.quantity }).from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
    .where(eq(cartItems.userId, userId)).orderBy(dishes.id);
}

type CartLine = Awaited<ReturnType<typeof loadCartLines>>[number];

export function summarize(lines: CartLine[], profile: Profile) {
  const total = lines.reduce((sum, l) => sum + l.dish.price * l.quantity, 0);
  const first = lines[0];
  const prep = Math.max(0, ...lines.map((l) => l.dish.prepMinutes));
  const travel = first ? travelMinutes(first.restaurant, profile) : 0;
  return {
    restaurant: first ? { id: first.restaurant.id, name: first.restaurant.name } : null,
    items: lines.map((l) => ({
      dishId: l.dish.id, name: l.dish.name, quantity: l.quantity,
      unitPrice: l.dish.price, lineTotal: l.dish.price * l.quantity,
    })),
    total, prepMinutes: prep, travelMinutes: travel,
    etaMinutes: first ? prep + travel : null,
    budget: profile.budget,
    overBudget: profile.budget !== null && total > profile.budget,
    needsSecondConfirmation: total > RECONFIRM_ABOVE,
  };
}

export async function viewCart(db: Db, user: AuthedUser) {
  const { prepMinutes: _p, travelMinutes: _t, ...cart } = summarize(await loadCartLines(db, user.id), user.profile);
  return cart;
}

export async function addToCart(
  db: Db, user: AuthedUser, input: { dishId: string; quantity: number; replaceCart?: boolean },
) {
  await db.transaction(async (tx) => {
    const { cart, profile } = await lockCart(tx, user);
    const [row] = await tx.select().from(dishes).innerJoin(restaurants, eq(dishes.restaurantId, restaurants.id))
      .where(eq(dishes.id, input.dishId));
    if (!row) throw new AppError(404, "DISH_NOT_FOUND", `There is no dish ${input.dishId}`);
    assertOrderable(row.dishes, row.restaurants, profile);

    if (cart.restaurantId && cart.restaurantId !== row.restaurants.id) {
      if (!input.replaceCart) {
        throw new AppError(409, "DIFFERENT_RESTAURANT",
          "The cart has items from another restaurant. Ask the user, then retry with replaceCart to start a new cart.");
      }
      await tx.delete(cartItems).where(eq(cartItems.userId, user.id));
    }
    const [item] = await tx.insert(cartItems).values({ userId: user.id, dishId: input.dishId, quantity: input.quantity })
      .onConflictDoUpdate({
        target: [cartItems.userId, cartItems.dishId],
        set: { quantity: sql`${cartItems.quantity} + excluded.quantity` },
      }).returning();
    if (item!.quantity > MAX_QUANTITY) {
      throw new AppError(422, "QUANTITY_TOO_LARGE", `At most ${MAX_QUANTITY} of one dish can be ordered`);
    }
    await bumpCart(tx, user.id, { restaurantId: row.restaurants.id });
  });
  return viewCart(db, user);
}

/** Sets an exact quantity for a dish already in the cart. Zero removes it. */
export async function setQuantity(db: Db, user: AuthedUser, dishId: string, quantity: number) {
  await db.transaction(async (tx) => {
    await lockCart(tx, user);
    const match = and(eq(cartItems.userId, user.id), eq(cartItems.dishId, dishId));
    const changed = quantity === 0
      ? await tx.delete(cartItems).where(match).returning()
      : await tx.update(cartItems).set({ quantity }).where(match).returning();
    if (!changed.length) throw new AppError(404, "NOT_IN_CART", `${dishId} is not in the cart`);
    const isEmpty = (await tx.$count(cartItems, eq(cartItems.userId, user.id))) === 0;
    await bumpCart(tx, user.id, isEmpty ? { restaurantId: null } : {});
  });
  return viewCart(db, user);
}

export async function emptyCart(tx: Db, userId: string) {
  await tx.delete(cartItems).where(eq(cartItems.userId, userId));
  await bumpCart(tx, userId, { restaurantId: null });
}

export async function clearCart(db: Db, user: AuthedUser) {
  await db.transaction(async (tx) => {
    await lockCart(tx, user);
    await emptyCart(tx, user.id);
  });
  return viewCart(db, user);
}
