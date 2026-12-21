import { distanceKm } from "./cities.ts";

type Point = { lat: number; lng: number };

const AVERAGE_SPEED_KMPH = 25;

/** Straight-line distance at an average city speed, rounded up to whole minutes. */
export const travelMinutes = (from: Point, to: Point) =>
  Math.max(1, Math.ceil((distanceKm(from, to) / AVERAGE_SPEED_KMPH) * 60));

export const ORDER_STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type OrderStatus = (typeof ORDER_STAGES)[number] | "CANCELLED";

type OrderTimes = { placedAt: Date; prepMinutes: number; travelMinutes: number; cancelledAt: Date | null };

/** When each stage starts. `speed` is how many simulated minutes pass per real minute. */
export function orderTimeline(order: OrderTimes, speed: number) {
  const startsAfter = {
    PLACED: 0, ACCEPTED: 1, PREPARING: 2,
    OUT_FOR_DELIVERY: order.prepMinutes, DELIVERED: order.prepMinutes + order.travelMinutes,
  };
  return ORDER_STAGES.map((status) => ({
    status, at: new Date(order.placedAt.getTime() + (startsAfter[status] * 60_000) / speed),
  }));
}

export function orderStatus(order: OrderTimes, now: Date, speed: number): OrderStatus {
  if (order.cancelledAt) return "CANCELLED";
  return orderTimeline(order, speed).findLast((stage) => stage.at <= now)?.status ?? "PLACED";
}
