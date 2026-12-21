import { and, desc, eq, gt } from "drizzle-orm";
import { z } from "zod";
import type { AuthedUser } from "../auth/middleware.ts";
import type { Db } from "../db/client.ts";
import { confirmations, groupCarts, orders, restaurants } from "../db/schema.ts";
import { orderStatus, orderTimeline } from "../domain/delivery.ts";
import { env } from "../env.ts";
import { AppError } from "../errors.ts";
import { assertOrderable, emptyCart, loadCartLines, lockCart, summarize } from "./cart.ts";

export const CONFIRMATION_MINUTES = 10;

const isUuid = (id: string) => z.uuid().safeParse(id).success;

/** Locks the cart and checks every line again, since menus and profiles change after items are added. */
async function checkedCart(tx: Db, user: AuthedUser) {
  const { cart, profile } = await lockCart(tx, user);
  const lines = await loadCartLines(tx, user.id);
  for (const line of lines) assertOrderable(line.dish, line.restaurant, profile);
  return { cart, profile, summary: summarize(lines, profile) };
}

async function createConfirmation(
  tx: Db, userId: string, { cart, profile, summary }: Awaited<ReturnType<typeof checkedCart>>, needsReconfirm: boolean,
) {
  const [row] = await tx.insert(confirmations).values({
    userId, restaurantId: summary.restaurant!.id, cartVersion: cart.version, total: summary.total,
    lines: summary.items.map(({ lineTotal: _, ...line }) => line),
    addressLine: profile.addressLine, needsReconfirm,
    expiresAt: new Date(Date.now() + CONFIRMATION_MINUTES * 60_000),
  }).returning();
  return {
    confirmationId: row!.id, expiresAt: row!.expiresAt.toISOString(),
    restaurant: summary.restaurant!, items: summary.items, total: summary.total,
    etaMinutes: summary.etaMinutes!, deliverTo: `${profile.addressLine}, ${profile.city}`,
    budget: summary.budget, overBudget: summary.overBudget,
  };
}

export async function previewOrder(db: Db, user: AuthedUser) {
  return db.transaction(async (tx) => {
    const checked = await checkedCart(tx, user);
    if (!checked.summary.restaurant) throw new AppError(409, "CART_EMPTY", "The cart is empty");
    const { needsSecondConfirmation } = checked.summary;
    return { ...(await createConfirmation(tx, user.id, checked, needsSecondConfirmation)), needsSecondConfirmation };
  });
}

/**
 * Places the order only for a confirmation that belongs to this user, is unused and unexpired, and still
 * matches the cart. Above the limit, the first call places nothing: it returns a second confirmation id.
 */
export async function placeOrder(db: Db, user: AuthedUser, confirmationId: string) {
  return db.transaction(async (tx) => {
    const checked = await checkedCart(tx, user);
    const [confirmation] = isUuid(confirmationId)
      ? await tx.select().from(confirmations)
          .where(and(eq(confirmations.id, confirmationId), eq(confirmations.userId, user.id)))
      : [];
    if (!confirmation) {
      throw new AppError(422, "CONFIRMATION_INVALID", "That confirmation id is not valid. Call preview_order first.");
    }
    if (confirmation.consumedAt) {
      throw new AppError(409, "CONFIRMATION_USED", "That confirmation id was already used. Preview again for a new order.");
    }
    if (confirmation.expiresAt <= new Date()) {
      throw new AppError(410, "CONFIRMATION_EXPIRED", "That confirmation id has expired. Preview the order again.");
    }
    const { cart, profile, summary } = checked;
    if (confirmation.cartVersion !== cart.version || confirmation.total !== summary.total) {
      throw new AppError(409, "CONFIRMATION_STALE", "The cart, price or profile changed after the preview. Preview the order again.");
    }

    await tx.update(confirmations).set({ consumedAt: new Date() }).where(eq(confirmations.id, confirmation.id));
    if (confirmation.needsReconfirm) {
      return {
        placed: false as const, reason: "SECOND_CONFIRMATION_REQUIRED" as const,
        message: `Nothing has been ordered. The total is ₹${summary.total}. Ask the user to confirm this amount, then call place_order with the new confirmation id.`,
        ...(await createConfirmation(tx, user.id, checked, false)),
      };
    }
    const [order] = await tx.insert(orders).values({
      userId: user.id, restaurantId: confirmation.restaurantId, confirmationId: confirmation.id,
      lines: confirmation.lines, total: confirmation.total, addressLine: `${profile.addressLine}, ${profile.city}`,
      prepMinutes: summary.prepMinutes, travelMinutes: summary.travelMinutes, placedAt: new Date(),
    }).returning();
    await emptyCart(tx, user.id);
    await tx.update(groupCarts).set({ expiresAt: new Date() })
      .where(and(eq(groupCarts.userId, user.id), gt(groupCarts.expiresAt, new Date())));
    return { placed: true as const, order: orderView(order!, summary.restaurant!.name) };
  });
}

function orderView(o: typeof orders.$inferSelect, restaurantName: string) {
  const status = orderStatus(o, new Date(), env.ORDER_SIM_SPEED);
  const timeline = orderTimeline(o, env.ORDER_SIM_SPEED).filter((s) => !o.cancelledAt || s.at <= o.cancelledAt);
  return {
    id: o.id, status, restaurant: { id: o.restaurantId, name: restaurantName }, items: o.lines, total: o.total,
    deliverTo: o.addressLine, placedAt: o.placedAt.toISOString(), etaMinutes: o.prepMinutes + o.travelMinutes,
    cancelledAt: o.cancelledAt?.toISOString() ?? null,
    timeline: timeline.map((s) => ({ status: s.status, at: s.at.toISOString() })),
  };
}

const orderNotFound = () => new AppError(404, "ORDER_NOT_FOUND", "You have no order with that id");

export async function getOrder(db: Db, user: AuthedUser, orderId: string) {
  const [row] = isUuid(orderId)
    ? await db.select().from(orders).innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
        .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
    : [];
  if (!row) throw orderNotFound();
  return orderView(row.orders, row.restaurants.name);
}

export async function listOrders(db: Db, user: AuthedUser, limit = 20) {
  const rows = await db.select().from(orders).innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(eq(orders.userId, user.id)).orderBy(desc(orders.placedAt)).limit(limit);
  return rows.map((r) => orderView(r.orders, r.restaurants.name));
}

/** Dishes this user orders most, so "my usual" has a meaning. */
export async function usualDishes(db: Db, user: AuthedUser) {
  const counts = new Map<string, { dishId: string; name: string; restaurant: string; times: number }>();
  for (const order of await listOrders(db, user, 30)) {
    if (order.status === "CANCELLED") continue;
    for (const item of order.items) {
      const seen = counts.get(item.dishId) ?? { dishId: item.dishId, name: item.name, restaurant: order.restaurant.name, times: 0 };
      counts.set(item.dishId, { ...seen, times: seen.times + 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.times - a.times).slice(0, 5);
}

/** An order can be cancelled until it leaves the restaurant. */
export async function cancelOrder(db: Db, user: AuthedUser, orderId: string) {
  if (!isUuid(orderId)) throw orderNotFound();
  await db.transaction(async (tx) => {
    const mine = and(eq(orders.id, orderId), eq(orders.userId, user.id));
    const [order] = await tx.select().from(orders).where(mine).for("update");
    if (!order) throw orderNotFound();
    const now = new Date();
    const status = orderStatus(order, now, env.ORDER_SIM_SPEED);
    if (status === "CANCELLED" || status === "OUT_FOR_DELIVERY" || status === "DELIVERED") {
      throw new AppError(409, "CANNOT_CANCEL", `This order is ${status} and can no longer be cancelled`);
    }
    await tx.update(orders).set({ cancelledAt: now }).where(mine);
  });
  return getOrder(db, user, orderId);
}
