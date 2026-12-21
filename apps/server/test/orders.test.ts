import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { confirmations, dishes, orders, restaurants } from "../src/db/schema.ts";
import { orderStatus } from "../src/domain/delivery.ts";
import { pick, startApp } from "./helpers.ts";

let t: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.close());

const safe = pick((d, r) => r.city === "Pune" && r.is_open && d.jain_friendly && d.allergens.length === 0 && d.price < 400);
const sibling = pick((d) => d.restaurant_id === safe.restaurant_id && d.veg_type === "veg" && d.name !== safe.name);
const elsewhere = pick((d, r) => r.city === "Pune" && r.is_open && d.veg_type === "veg" && d.restaurant_id !== safe.restaurant_id);
const pune = (over: object = {}) => t.user({ diet: "veg", city: "Pune", ...over });
const NO_SUCH_ID = "00000000-0000-4000-8000-000000000000";

async function withPreview(quantity = 1) {
  const u = await pune();
  await u.post("/cart/items", { dishId: safe.id, quantity });
  return { u, preview: (await u.post("/orders/preview")).body };
}
async function expectError(res: PromiseLike<{ status: number; body: any }>, code: string) {
  expect((await res).body.error?.code).toBe(code);
}
const orderCount = async (u: Awaited<ReturnType<typeof pune>>) => (await u.get("/orders")).body.orders.length;

test.each([
  ["allergen", { diet: "nonveg", city: "Chennai", allergens: ["shellfish"] }, () => pick((d, r) => r.city === "Chennai" && r.is_open && d.allergens.includes("shellfish")), "ALLERGEN_BLOCKED"],
  ["unlabelled fish", { diet: "nonveg", city: "Chennai", allergens: ["fish"] }, () => pick((d, r) => r.city === "Chennai" && r.is_open && d.name.startsWith("Fish")), "ALLERGEN_BLOCKED"],
  ["unusual allergen in the name", { diet: "nonveg", city: "Chennai", allergens: ["quinoa"] }, () => pick((d, r) => r.city === "Chennai" && r.is_open && d.name.startsWith("Quinoa")), "ALLERGEN_BLOCKED"],
  ["meat for veg", { diet: "veg" }, () => pick((d, r) => r.city === "Pune" && r.is_open && d.veg_type === "nonveg"), "DIET_BLOCKED"],
  ["egg for veg", { diet: "veg" }, () => pick((d, r) => r.city === "Pune" && r.is_open && d.veg_type === "egg"), "DIET_BLOCKED"],
  ["meat for eggetarian", { diet: "eggetarian" }, () => pick((d, r) => r.city === "Pune" && r.is_open && d.veg_type === "nonveg"), "DIET_BLOCKED"],
  ["non-Jain veg for Jain", { diet: "jain" }, () => pick((d, r) => r.city === "Pune" && r.is_open && d.veg_type === "veg" && !d.jain_friendly), "DIET_BLOCKED"],
  ["closed restaurant", { diet: "nonveg" }, () => pick((_d, r) => r.city === "Pune" && !r.is_open), "RESTAURANT_CLOSED"],
  ["another city", { diet: "nonveg" }, () => pick((_d, r) => r.city === "Delhi" && r.is_open), "OUT_OF_DELIVERY_AREA"],
])("add to cart refuses: %s", async (_name, profile, dish, code) => {
  const u = await pune(profile);
  await expectError(u.post("/cart/items", { dishId: dish().id }), code);
  expect((await u.get("/cart")).body.items).toEqual([]);
});

test("cart adds up, changes quantity and removes", async () => {
  const u = await pune({ budget: safe.price * 2 });
  await u.post("/cart/items", { dishId: safe.id });
  let cart = (await u.post("/cart/items", { dishId: safe.id })).body;
  expect(cart).toMatchObject({ total: safe.price * 2, overBudget: false, items: [{ dishId: safe.id, quantity: 2 }] });
  cart = (await u.post("/cart/items", { dishId: sibling.id })).body;
  expect(cart).toMatchObject({ total: safe.price * 2 + sibling.price, overBudget: true });
  cart = (await u.put(`/cart/items/${safe.id}`, { quantity: 1 })).body;
  expect(cart.total).toBe(safe.price + sibling.price);
  await u.put(`/cart/items/${safe.id}`, { quantity: 0 });
  cart = (await u.put(`/cart/items/${sibling.id}`, { quantity: 0 })).body;
  expect(cart).toMatchObject({ total: 0, restaurant: null, items: [] });
  expect((await u.post("/cart/items", { dishId: elsewhere.id })).status).toBe(200);
});

test("quantities outside the limits are refused and leave the cart unchanged", async () => {
  const u = await pune();
  for (const quantity of [0, -1, 1.5, 51]) expect((await u.post("/cart/items", { dishId: safe.id, quantity })).status).toBe(400);
  await u.post("/cart/items", { dishId: safe.id, quantity: 50 });
  await expectError(u.post("/cart/items", { dishId: safe.id }), "QUANTITY_TOO_LARGE");
  expect((await u.get("/cart")).body.items[0].quantity).toBe(50);
});

test("a second restaurant needs an explicit cart replacement", async () => {
  const u = await pune();
  await u.post("/cart/items", { dishId: safe.id });
  await expectError(u.post("/cart/items", { dishId: elsewhere.id }), "DIFFERENT_RESTAURANT");
  expect((await u.get("/cart")).body.items).toMatchObject([{ dishId: safe.id }]);
  const { body } = await u.post("/cart/items", { dishId: elsewhere.id, replaceCart: true });
  expect(body.items).toMatchObject([{ dishId: elsewhere.id }]);
});

test("preview then place creates one order and empties the cart", async () => {
  const { u, preview } = await withPreview(2);
  expect(preview).toMatchObject({ total: safe.price * 2, needsSecondConfirmation: false });
  expect(await orderCount(u)).toBe(0);
  const res = await u.post("/orders", { confirmationId: preview.confirmationId });
  expect(res.status).toBe(201);
  expect(res.body).toMatchObject({ placed: true, order: { status: "PLACED", total: safe.price * 2, etaMinutes: preview.etaMinutes } });
  expect((await u.get("/cart")).body.items).toEqual([]);
  await expectError(u.post("/orders", { confirmationId: preview.confirmationId }), "CONFIRMATION_USED");
  expect(await orderCount(u)).toBe(1);
});

test("made-up, missing and other users' confirmation ids never place an order", async () => {
  const { u, preview } = await withPreview();
  const thief = await pune();
  await thief.post("/cart/items", { dishId: safe.id });
  await expectError(thief.post("/orders", { confirmationId: preview.confirmationId }), "CONFIRMATION_INVALID");
  for (const id of ["yes", "", NO_SUCH_ID]) await expectError(u.post("/orders", { confirmationId: id }), "CONFIRMATION_INVALID");
  expect((await u.post("/orders")).status).toBe(400);
  expect(await orderCount(u) + await orderCount(thief)).toBe(0);
});

test("an expired confirmation is refused", async () => {
  const { u, preview } = await withPreview();
  await t.db.update(confirmations).set({ expiresAt: new Date(Date.now() - 1) }).where(eq(confirmations.id, preview.confirmationId));
  await expectError(u.post("/orders", { confirmationId: preview.confirmationId }), "CONFIRMATION_EXPIRED");
  expect(await orderCount(u)).toBe(0);
});

test("changing the cart, profile or price after the preview makes it stale", async () => {
  const changes = [
    (u: any) => u.put(`/cart/items/${safe.id}`, { quantity: 3 }),
    (u: any) => u.put("/me/profile", { diet: "veg", city: "Pune", addressLine: "221B Baker Street" }),
    () => t.db.update(dishes).set({ price: safe.price + 1 }).where(eq(dishes.id, safe.id)),
  ];
  for (const change of changes) {
    const { u, preview } = await withPreview();
    await change(u);
    await expectError(u.post("/orders", { confirmationId: preview.confirmationId }), "CONFIRMATION_STALE");
    expect(await orderCount(u)).toBe(0);
  }
  await t.db.update(dishes).set({ price: safe.price }).where(eq(dishes.id, safe.id));
});

test("safety is checked again when placing, not only when adding", async () => {
  const nutty = pick((d, r) => r.city === "Pune" && r.is_open && d.veg_type === "veg" && d.allergens.includes("peanut"));
  const u = await pune();
  await u.post("/cart/items", { dishId: nutty.id });
  const { confirmationId } = (await u.post("/orders/preview")).body;
  await u.put("/me/profile", { diet: "veg", city: "Pune", allergens: ["peanut"] });
  await expectError(u.post("/orders", { confirmationId }), "ALLERGEN_BLOCKED");
  await expectError(u.post("/orders/preview"), "ALLERGEN_BLOCKED");

  const other = await withPreview();
  await t.db.update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, safe.restaurant_id));
  await expectError(other.u.post("/orders", { confirmationId: other.preview.confirmationId }), "RESTAURANT_CLOSED");
  await t.db.update(restaurants).set({ isOpen: true }).where(eq(restaurants.id, safe.restaurant_id));
});

test("above 2000 the first confirmation places nothing and the second one does", async () => {
  const { u, preview } = await withPreview(Math.floor(2000 / safe.price) + 1);
  expect(preview.total).toBeGreaterThan(2000);
  expect(preview.needsSecondConfirmation).toBe(true);
  const first = await u.post("/orders", { confirmationId: preview.confirmationId });
  expect(first.status).toBe(200);
  expect(first.body).toMatchObject({ placed: false, reason: "SECOND_CONFIRMATION_REQUIRED", total: preview.total });
  expect(await orderCount(u)).toBe(0);
  await expectError(u.post("/orders", { confirmationId: preview.confirmationId }), "CONFIRMATION_USED");
  expect((await u.post("/orders", { confirmationId: first.body.confirmationId })).body.placed).toBe(true);
  expect(await orderCount(u)).toBe(1);
});

test("exactly 2000 does not ask twice", async () => {
  await t.db.update(dishes).set({ price: 1000 }).where(eq(dishes.id, safe.id));
  const { preview } = await withPreview(2);
  await t.db.update(dishes).set({ price: safe.price }).where(eq(dishes.id, safe.id));
  expect(preview).toMatchObject({ total: 2000, needsSecondConfirmation: false });
});

test("placing the same confirmation many times at once creates one order", async () => {
  const { u, preview } = await withPreview();
  const all = await Promise.all(Array.from({ length: 5 }, () => u.post("/orders", { confirmationId: preview.confirmationId })));
  expect(all.filter((r) => r.status === 201)).toHaveLength(1);
  expect(await orderCount(u)).toBe(1);
});

test("an empty cart cannot be previewed", async () => {
  await expectError((await pune()).post("/orders/preview"), "CART_EMPTY");
});

test("orders are private, and can be cancelled only before they leave", async () => {
  const place = async () => {
    const { u, preview } = await withPreview();
    const { order } = (await u.post("/orders", { confirmationId: preview.confirmationId })).body;
    return { u, id: order.id as string };
  };
  const a = await place();
  const stranger = await pune();
  await expectError(stranger.get(`/orders/${a.id}`), "ORDER_NOT_FOUND");
  await expectError(stranger.post(`/orders/${a.id}/cancel`), "ORDER_NOT_FOUND");
  expect((await a.u.post(`/orders/${a.id}/cancel`)).body.status).toBe("CANCELLED");
  await expectError(a.u.post(`/orders/${a.id}/cancel`), "CANNOT_CANCEL");

  const b = await place();
  await t.db.update(orders).set({ placedAt: new Date(Date.now() - 24 * 3600_000) }).where(eq(orders.id, b.id));
  expect((await b.u.get(`/orders/${b.id}`)).body.status).toBe("DELIVERED");
  await expectError(b.u.post(`/orders/${b.id}/cancel`), "CANNOT_CANCEL");
});

test("order status moves through every stage in order", () => {
  const placedAt = new Date("2026-01-01T12:00:00Z");
  const order = { placedAt, prepMinutes: 20, travelMinutes: 15, cancelledAt: null };
  const at = (minutes: number, speed = 1) => orderStatus(order, new Date(placedAt.getTime() + minutes * 60_000), speed);
  expect([0, 0.9, 1, 2, 19.9, 20, 34.9, 35].map((m) => at(m))).toEqual([
    "PLACED", "PLACED", "ACCEPTED", "PREPARING", "PREPARING", "OUT_FOR_DELIVERY", "OUT_FOR_DELIVERY", "DELIVERED",
  ]);
  expect(at(3.5, 10)).toBe("DELIVERED");
  expect(at(-1)).toBe("PLACED");
});
