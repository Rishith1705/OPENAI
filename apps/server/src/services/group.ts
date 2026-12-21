import { randomBytes } from "node:crypto";
import { and, desc, eq, gt } from "drizzle-orm";
import { type AuthedUser, loadUser, withExtraNeeds } from "../auth/middleware.ts";
import type { Db } from "../db/client.ts";
import { dishes, groupCarts, groupItems } from "../db/schema.ts";
import { normalizeAllergens } from "../domain/allergens.ts";
import { AppError } from "../errors.ts";
import { addToCart, viewCart } from "./cart.ts";
import { getMenu } from "./catalogue.ts";

const HOURS_OPEN = 2;
export const GUEST_MAX_QUANTITY = 5;

async function activeGroup(db: Db, userId: string) {
  const [group] = await db.select().from(groupCarts)
    .where(and(eq(groupCarts.userId, userId), gt(groupCarts.expiresAt, new Date())))
    .orderBy(desc(groupCarts.createdAt)).limit(1);
  return group;
}

const contributions = (db: Db, code: string) =>
  db.select({ guest: groupItems.guestName, dish: dishes.name, quantity: groupItems.quantity }).from(groupItems)
    .innerJoin(dishes, eq(groupItems.dishId, dishes.id)).where(eq(groupItems.code, code)).orderBy(groupItems.createdAt);

export async function groupStatus(db: Db, userId: string) {
  const group = await activeGroup(db, userId);
  return group ? { code: group.code, expiresAt: group.expiresAt.toISOString(), added: await contributions(db, group.code) } : null;
}

/** Opens the host's cart to anyone with the link. The cart's restaurant decides the menu friends see. */
export async function startGroup(db: Db, host: AuthedUser) {
  if (!(await viewCart(db, host)).restaurant) {
    throw new AppError(409, "CART_EMPTY", "Add one dish first, so friends know which restaurant to pick from");
  }
  if (!(await activeGroup(db, host.id))) {
    await db.insert(groupCarts).values({
      code: randomBytes(12).toString("base64url"), userId: host.id, expiresAt: new Date(Date.now() + HOURS_OPEN * 3600_000),
    });
  }
  return (await groupStatus(db, host.id))!;
}

async function hostOf(db: Db, code: string) {
  const [group] = await db.select().from(groupCarts).where(and(eq(groupCarts.code, code), gt(groupCarts.expiresAt, new Date())));
  const host = group && (await loadUser(db, group.userId));
  if (!host) throw new AppError(404, "GROUP_NOT_FOUND", "This group order has ended or the link is wrong");
  return host;
}

/** What a friend sees. It leaves out the host's address, profile and past orders. */
export async function viewGroup(db: Db, code: string) {
  const host = await hostOf(db, code);
  const cart = await viewCart(db, host);
  const menu = cart.restaurant && (await getMenu(db, host, cart.restaurant.id));
  return {
    host: host.name.split(" ")[0], restaurant: cart.restaurant,
    dishes: (menu?.dishes ?? []).filter((d) => d.safeForYou)
      .map(({ id, name, price, vegType, spiceLevel, allergens }) => ({ id, name, price, vegType, spiceLevel, allergens })),
    added: await contributions(db, code),
  };
}

/** The host's rules always apply, because it is their order. The friend's allergens are checked too. */
export async function addAsGuest(
  db: Db, code: string, input: { guestName: string; dishId: string; quantity: number; allergens: string[] },
) {
  const host = await hostOf(db, code);
  if (!(await viewCart(db, host)).restaurant) {
    throw new AppError(409, "CART_EMPTY", "The host's cart is empty right now. Ask them to pick a restaurant again.");
  }
  await addToCart(db, withExtraNeeds(host, { allergens: normalizeAllergens(input.allergens) }), input);
  await db.insert(groupItems).values({ code, guestName: input.guestName, dishId: input.dishId, quantity: input.quantity });
  return viewGroup(db, code);
}
