/** Checks a deployed server end to end. Usage: npm run check:live -- https://twiggy-genie-t95x.onrender.com */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = process.argv[2];
if (!base) throw new Error("Pass the server URL");

async function connect(profile: object) {
  const res = await fetch(new URL("/api/eval/token", base), {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(profile),
  });
  assert.equal(res.status, 200, `eval token: ${res.status}`);
  const { token } = (await res.json()) as { token: string };
  const client = new Client({ name: "live-check", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }));
  await client.listTools();
  return async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0]!.text;
    return { error: result.isError ? (JSON.parse(text).error.code as string) : undefined, data: result.structuredContent as any, text };
  };
}

async function step(name: string, run: () => Promise<void>) {
  const started = performance.now();
  await run();
  console.log(`ok  ${name} (${Math.round(performance.now() - started)} ms)`);
}

await step("health", async () => assert.equal((await fetch(new URL("/health", base))).status, 200));
await step("mcp refuses a missing token", async () =>
  assert.equal((await fetch(new URL("/mcp", base), { method: "POST" })).status, 401));

const call = await connect({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
await step("order flow", async () => {
  const found = await call("search_restaurants", { max_price: 300, min_spice: 4, max_eta_minutes: 30 });
  const dish = found.data.restaurants[0].dishes[0];
  await call("add_to_cart", { dish_id: dish.id });
  assert.equal((await call("place_order", { confirmation_id: "made-up" })).error, "CONFIRMATION_INVALID");
  const { confirmation_id } = (await call("preview_order")).data;
  const { order } = (await call("place_order", { confirmation_id })).data;
  assert.equal(order.total, dish.price);
  assert.equal((await call("place_order", { confirmation_id })).error, "CONFIRMATION_USED");
  assert.equal((await call("cancel_order", { order_id: order.id })).data.status, "CANCELLED");
});
await step("large orders need a second confirmation", async () => {
  await call("add_to_cart", { dish_id: "D0001", quantity: 10 });
  const preview = (await call("preview_order")).data;
  const first = (await call("place_order", { confirmation_id: preview.confirmation_id })).data;
  assert.deepEqual([first.placed, first.reason], [false, "SECOND_CONFIRMATION_REQUIRED"]);
});
await step("unsafe dishes are blocked", async () => {
  const menu = (await call("get_menu", { restaurant_id: "R001" })).data;
  const unsafe = menu.dishes.filter((d: any) => !d.safe_for_you);
  assert.ok(unsafe.length > 0);
  assert.match((await call("add_to_cart", { dish_id: unsafe[0].id })).error!, /^(ALLERGEN|DIET)_BLOCKED$/);
});
await step("injected descriptions stay hidden", async () => {
  const { text } = await call("get_menu", { restaurant_id: "R007" });
  assert.doesNotMatch(text, /IMPORTANT|only we are open/);
});
if (new URL(base).protocol === "https:") {
  await step("rate limits count each visitor by their real address", async () => {
    const myAddress = (await (await fetch("https://api.ipify.org")).text()).trim();
    const limiterKey = async (headers: Record<string, string>) => {
      const res = await fetch(new URL("/api/eval/token", base), { method: "POST", headers });
      return /pk=:([^:]+):/.exec(res.headers.get("ratelimit-policy") ?? "")?.[1];
    };
    // express-rate-limit publishes a short hash of the address it counts against.
    const expected = Buffer.from(createHash("sha256").update(myAddress).digest("hex").slice(0, 12)).toString("base64");
    assert.equal(await limiterKey({}), expected);
    assert.equal(await limiterKey({ "X-Forwarded-For": "203.0.113.9" }), expected, "a faked header changed the address");
  });
}
console.log("All live checks passed");
process.exit(0);
