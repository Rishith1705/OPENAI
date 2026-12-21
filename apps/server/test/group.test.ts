import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import request from "supertest";
import { afterAll, beforeAll, expect, test } from "vitest";
import { pick, rawDishes, startApp } from "./helpers.ts";

let t: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.close());

const main = pick((d, r) => r.city === "Bengaluru" && r.is_open && d.veg_type === "veg" && d.allergens.length === 0 &&
  rawDishes.some((x) => x.restaurant_id === r.id && x.veg_type === "veg" && x.allergens.includes("peanut")));
const inSame = (rule: (d: typeof main) => boolean) => pick((d) => d.restaurant_id === main.restaurant_id && rule(d));

async function hostGroup(profile: object = { diet: "veg", city: "Bengaluru" }) {
  const host = await t.user(profile);
  await host.post("/cart/items", { dishId: main.id });
  const { code } = (await host.post("/group")).body;
  const join = (body: object) => request(t.app).post(`/api/group/${code}/items`).send(body);
  return { host, code, join, view: () => request(t.app).get(`/api/group/${code}`) };
}

test("a friend adds a dish and it lands in the host's cart with their name", async () => {
  const { host, join, view } = await hostGroup();
  const dish = inSame((d) => d.veg_type === "veg" && d.id !== main.id);
  const res = await join({ guestName: "Ravi", dishId: dish.id, quantity: 2 });
  expect(res.body.added).toEqual([{ guest: "Ravi", dish: dish.name, quantity: 2 }]);
  expect((await host.get("/cart")).body.items).toContainEqual(expect.objectContaining({ dishId: dish.id, quantity: 2 }));
  expect((await view()).text).not.toMatch(/address|email|budget|city centre/i);
});

test("the host's diet and the friend's allergens both apply", async () => {
  const { host, join, view } = await hostGroup();
  const peanut = inSame((d) => d.veg_type === "veg" && d.allergens.includes("peanut"));
  const blocked = await join({ guestName: "Ravi", dishId: peanut.id, allergens: ["peanuts"] });
  expect(blocked.body.error.code).toBe("ALLERGEN_BLOCKED");
  const veg = new Set((await view()).body.dishes.map((d: any) => d.vegType));
  expect([...veg]).toEqual(["veg"]);
  const meat = pick((d, r) => r.city === "Bengaluru" && r.is_open && d.veg_type === "nonveg");
  expect((await join({ guestName: "Ravi", dishId: meat.id })).body.error.code).toBe("DIET_BLOCKED");
  expect((await host.get("/cart")).body.items).toHaveLength(1);
});

test("a friend's change makes the host's preview stale", async () => {
  const { host, join } = await hostGroup();
  const { confirmationId } = (await host.post("/orders/preview")).body;
  await join({ guestName: "Ravi", dishId: main.id });
  expect((await host.post("/orders", { confirmationId })).body.error.code).toBe("CONFIRMATION_STALE");
});

test("the link stops working once the order is placed", async () => {
  const { host, join, view } = await hostGroup();
  const { confirmationId } = (await host.post("/orders/preview")).body;
  expect((await host.post("/orders", { confirmationId })).status).toBe(201);
  expect((await view()).status).toBe(404);
  expect((await join({ guestName: "Ravi", dishId: main.id })).status).toBe(404);
  expect((await request(t.app).get("/api/group/not-a-real-code")).status).toBe(404);
});

test("a group needs a restaurant, and friends have a quantity limit", async () => {
  const empty = await t.user({ diet: "veg", city: "Pune" });
  expect((await empty.post("/group")).body.error.code).toBe("CART_EMPTY");
  const { join } = await hostGroup();
  expect((await join({ guestName: "Ravi", dishId: main.id, quantity: 6 })).status).toBe(400);
  expect((await join({ guestName: "", dishId: main.id })).status).toBe(400);
});

test("live updates push a cart change made elsewhere", async () => {
  const token = await t.token({ diet: "veg", city: "Bengaluru" });
  const headers = { Authorization: `Bearer ${token}` };
  let http!: Server;
  await new Promise<void>((ready) => { http = t.app.listen(0, "127.0.0.1", () => ready()); });
  const stop = new AbortController();
  try {
    const res = await fetch(`http://127.0.0.1:${(http.address() as AddressInfo).port}/api/events`, { headers, signal: stop.signal });
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    expect((await reader.read()).value).toContain('"items":[]');
    await request(t.app).post("/api/cart/items").set(headers).send({ dishId: main.id });
    let text = "";
    while (!text.includes(main.id)) text += (await reader.read()).value;
    expect(text).toContain(main.name);
  } finally {
    stop.abort();
    http.close();
    http.closeAllConnections();
    // Let the server notice the closed connection before the database goes away.
    await new Promise((r) => setTimeout(r, 200));
  }
}, 15_000);
