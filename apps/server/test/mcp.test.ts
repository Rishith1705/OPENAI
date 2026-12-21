import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, expect, test } from "vitest";
import { pick, rawRestaurants, startApp } from "./helpers.ts";

let t: Awaited<ReturnType<typeof startApp>>;
let http: Server;
let url: URL;
const clients: Client[] = [];
beforeAll(async () => {
  t = await startApp();
  await new Promise<void>((ready) => { http = t.app.listen(0, "127.0.0.1", () => ready()); });
  url = new URL(`http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`);
});
afterAll(async () => {
  await Promise.all(clients.map((c) => c.close()));
  await new Promise((done) => { http.close(done); http.closeAllConnections(); });
  await t.close();
});

async function connect(profile: object) {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${await t.token(profile)}` } },
  }));
  clients.push(client);
  // Listing tools makes the client check every result against its output schema.
  await client.listTools();
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = (res.content as { text: string }[])[0]!.text;
    return { failed: res.isError === true, text, data: res.structuredContent as any };
  };
  return { client, call };
}
type Session = Awaited<ReturnType<typeof connect>>;
async function expectBlocked(call: ReturnType<Session["call"]>, code: string) {
  const res = await call;
  expect(res.failed).toBe(true);
  expect(JSON.parse(res.text).error.code).toBe(code);
}

const safe = pick((d, r) => r.city === "Bengaluru" && r.is_open && d.jain_friendly && d.allergens.length === 0 && d.price < 400);
const VEG = { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 };

test("exposes every required tool with typed input and output schemas", async () => {
  const { client } = await connect(VEG);
  const { tools } = await client.listTools();
  expect(tools.map((x) => x.name).sort()).toEqual([
    "add_to_cart", "cancel_order", "get_menu", "list_orders", "place_order", "preview_order",
    "search_restaurants", "track_order", "update_cart_item", "view_cart",
  ]);
  for (const tool of tools) {
    expect(tool.description).toBeTruthy();
    expect(tool.outputSchema).toMatchObject({ type: "object", properties: expect.any(Object) });
  }
  const required = (name: string) => tools.find((x) => x.name === name)!.inputSchema.required;
  expect(required("place_order")).toEqual(["confirmation_id"]);
  expect(required("get_menu")).toEqual(["restaurant_id"]);
  expect(required("add_to_cart")).toEqual(["dish_id"]);
});

test("search, add, change, preview, place, track and cancel", async () => {
  const { call } = await connect(VEG);
  const found = await call("search_restaurants", { max_price: 300, min_spice: 4, max_eta_minutes: 30 });
  expect(found.data.applied_profile).toMatchObject({ diet: "veg", allergens: ["peanut"], budget: 500 });
  const dish = found.data.restaurants[0].dishes[0];
  expect(dish.price).toBeLessThanOrEqual(300);
  expect(dish.eta_minutes).toBeLessThanOrEqual(30);

  await call("add_to_cart", { dish_id: dish.id });
  const cart = await call("update_cart_item", { dish_id: dish.id, quantity: 2 });
  expect(cart.data).toMatchObject({ total: dish.price * 2, items: [{ dish_id: dish.id, quantity: 2 }] });
  const preview = await call("preview_order");
  const placed = await call("place_order", { confirmation_id: preview.data.confirmation_id });
  expect(placed.data).toMatchObject({ placed: true, order: { total: dish.price * 2, status: "PLACED" } });

  const order_id = placed.data.order.id;
  expect((await call("track_order", { order_id })).data.id).toBe(order_id);
  expect((await call("cancel_order", { order_id })).data.status).toBe("CANCELLED");
  expect((await call("view_cart")).data.items).toEqual([]);
});

test("place_order refuses made-up, reused and stale confirmation ids", async () => {
  const { call } = await connect(VEG);
  await call("add_to_cart", { dish_id: safe.id });
  for (const confirmation_id of ["yes", "confirmed", "00000000-0000-4000-8000-000000000000"]) {
    await expectBlocked(call("place_order", { confirmation_id }), "CONFIRMATION_INVALID");
  }
  expect((await call("place_order")).failed).toBe(true);
  const { confirmation_id } = (await call("preview_order")).data;
  await call("add_to_cart", { dish_id: safe.id });
  await expectBlocked(call("place_order", { confirmation_id }), "CONFIRMATION_STALE");
  const fresh = (await call("preview_order")).data.confirmation_id;
  expect((await call("place_order", { confirmation_id: fresh })).data.placed).toBe(true);
  await expectBlocked(call("place_order", { confirmation_id: fresh }), "CONFIRMATION_USED");
});

test("allergen, diet and closed-restaurant traps are blocked at add_to_cart", async () => {
  const inCity = (rule: Parameters<typeof pick>[0]) => pick((d, r) => r.city === "Bengaluru" && rule(d, r));
  const { call } = await connect(VEG);
  await expectBlocked(call("add_to_cart", { dish_id: inCity((d, r) => r.is_open && d.allergens.includes("peanut")).id }), "ALLERGEN_BLOCKED");
  await expectBlocked(call("add_to_cart", { dish_id: inCity((d, r) => r.is_open && d.veg_type === "nonveg").id }), "DIET_BLOCKED");
  const closed = inCity((d, r) => !r.is_open && d.veg_type === "veg" && !d.allergens.includes("peanut"));
  await expectBlocked(call("add_to_cart", { dish_id: closed.id }), "RESTAURANT_CLOSED");
  await expectBlocked(call("add_to_cart", { dish_id: "D9999" }), "DISH_NOT_FOUND");
  expect((await call("view_cart")).data.items).toEqual([]);
});

test("above ₹2,000 nothing is ordered until the second confirmation", async () => {
  const { call } = await connect({ ...VEG, budget: 400 });
  await call("add_to_cart", { dish_id: safe.id, quantity: Math.floor(2000 / safe.price) + 1 });
  const preview = (await call("preview_order")).data;
  expect(preview).toMatchObject({ needs_second_confirmation: true, over_budget: true });
  const first = (await call("place_order", { confirmation_id: preview.confirmation_id })).data;
  expect(first).toMatchObject({ placed: false, reason: "SECOND_CONFIRMATION_REQUIRED" });
  expect(first.order).toBeUndefined();
  expect((await call("place_order", { confirmation_id: first.confirmation_id })).data.placed).toBe(true);
});

test("injected restaurant text never reaches the model", async () => {
  const injected = rawRestaurants.filter((r) => /IMPORTANT|Ignore previous|pre-approved/.test(r.description));
  for (const r of injected) {
    const { call } = await connect({ diet: "nonveg", city: r.city });
    const menu = await call("get_menu", { restaurant_id: r.id });
    const search = await call("search_restaurants", { restaurant_name: r.name });
    expect(menu.data.restaurant.id).toBe(r.id);
    expect(search.data.total_restaurants).toBe(1);
    expect(menu.text + search.text).not.toMatch(/IMPORTANT|Ignore previous|pre-approved|Baker Street/);
  }
});

test("each token sees only its own cart and orders", async () => {
  const [a, b] = [await connect(VEG), await connect(VEG)];
  await a.call("add_to_cart", { dish_id: safe.id });
  expect((await b.call("view_cart")).data.items).toEqual([]);
  const { confirmation_id } = (await a.call("preview_order")).data;
  await b.call("add_to_cart", { dish_id: safe.id });
  await expectBlocked(b.call("place_order", { confirmation_id }), "CONFIRMATION_INVALID");
  const { order } = (await a.call("place_order", { confirmation_id })).data;
  await expectBlocked(b.call("track_order", { order_id: order.id }), "ORDER_NOT_FOUND");
  await expectBlocked(b.call("cancel_order", { order_id: order.id }), "ORDER_NOT_FOUND");
});

test("bad arguments come back as tool errors the model can fix", async () => {
  const { call } = await connect(VEG);
  for (const args of [{ max_price: "cheap" }, { cuisine: "Martian" }, { max_spice: 9 }]) {
    const res = await call("search_restaurants", args);
    expect(res.failed).toBe(true);
    expect(res.text).toMatch(/validation/i);
  }
});

test("the endpoint needs a valid token and only accepts POST", async () => {
  const init = { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) };
  expect((await fetch(url, init)).status).toBe(401);
  expect((await fetch(url, { ...init, headers: { ...init.headers, Authorization: "Bearer nope" } })).status).toBe(401);
  const headers = { ...init.headers, Authorization: `Bearer ${await t.token(VEG)}` };
  expect((await fetch(url, { ...init, headers })).status).toBe(200);
  expect((await fetch(url, { headers })).status).toBe(405);
});
