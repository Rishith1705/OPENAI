import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { dynamicTool, jsonSchema, type ToolSet } from "ai";
import type { AuthedUser } from "../auth/middleware.ts";
import type { Db } from "../db/client.ts";
import type { DishCard } from "../db/schema.ts";
import { createMcpServer } from "../mcp/server.ts";

export type ToolOutcome = { name: string; args: Record<string, unknown>; ok: boolean; data: Record<string, any>; summary: string };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One readable line per tool call, for the trace in the chat. */
const RULE_CODES = /BLOCKED|NOT_ALLOWED|CONFIRMATION|OUT_OF_DELIVERY_AREA|RESTAURANT_CLOSED|QUANTITY_TOO_LARGE/;

function summarize(name: string, args: Record<string, any>, ok: boolean, data: Record<string, any>, shown?: string): string {
  if (!ok) {
    const { code = "", message = "That did not work" } = data.error ?? {};
    return `${RULE_CODES.test(code) ? "Blocked" : "Did not work"}: ${shown ?? message}`;
  }
  switch (name) {
    case "search_restaurants": {
      const about = [
        args.query && `"${args.query}"`, args.restaurant_name && `at "${args.restaurant_name}"`, args.cuisine,
        args.max_price && `under ₹${args.max_price}`, args.max_eta_minutes && `within ${args.max_eta_minutes} min`,
        args.min_spice && "spicy", args.max_spice !== undefined && "mild",
      ].filter(Boolean).join(", ");
      const hidden = data.hidden.allergen + data.hidden.diet;
      return `Searched ${about || "the city"}: ${plural(data.total_restaurants, "restaurant")}${hidden ? `, ${plural(hidden, "unsafe dish").replace("dishs", "dishes")} hidden` : ""}`;
    }
    case "get_menu": return `Read the menu of ${data.restaurant.name}`;
    case "add_to_cart": return `Added ${data.items.find((i: any) => i.dish_id === args.dish_id)?.name ?? "a dish"} × ${args.quantity ?? 1}`;
    case "update_cart_item": return args.quantity === 0 ? "Removed a dish" : `Changed quantity to ${args.quantity}`;
    case "view_cart": return `Checked the cart: ${plural(data.items.length, "dish").replace("dishs", "dishes")}, ₹${data.total}`;
    case "preview_order": return `Prepared a preview: ₹${data.total}, about ${data.eta_minutes} min`;
    case "place_order": return data.placed ? "Placed the order" : "Asked for a second confirmation";
    case "track_order": return `Order is ${data.status.replaceAll("_", " ").toLowerCase()}`;
    case "cancel_order": return "Cancelled the order";
    case "list_orders": return `Looked at ${plural(data.orders.length, "past order")}`;
    default: return name;
  }
}

/** The best dish from each restaurant found, to show as cards. */
export function dishCards(data: Record<string, any>): DishCard[] {
  return data.restaurants.slice(0, 4).map((r: any) => {
    const d = r.dishes[0];
    return { id: d.id, name: d.name, price: d.price, rating: d.rating, spice: d.spice_level, vegType: d.veg_type, eta: d.eta_minutes, restaurant: r.name };
  });
}

/**
 * Connects Genie to the same MCP server that outside assistants use, in memory instead of over HTTP.
 * `before` may veto a call or change its arguments. `after` sees every result.
 */
export async function connectTools(db: Db, user: AuthedUser, hooks: {
  /** A refusal carries a note for the model and a shorter one for the person. */
  before: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown> | { refuse: string; shown: string }>;
  after: (outcome: ToolOutcome) => Record<string, unknown> | undefined;
}) {
  const server = createMcpServer(db, user);
  const client = new Client({ name: "genie", version: "1.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

  // A model can request several tools at once. Running them in order keeps "add, then preview" correct.
  let queue: Promise<unknown> = Promise.resolve();
  const run = async (name: string, given: Record<string, unknown>) => {
    const args = await hooks.before(name, given);
    let ok = false;
    let data: Record<string, any>;
    if (typeof args.refuse === "string") {
      data = { error: { code: "NOT_ALLOWED", message: args.refuse } };
    } else {
      const result = await client.callTool({ name, arguments: args });
      const text = (result.content as { text: string }[])[0]?.text ?? "";
      ok = !result.isError;
      if (ok) data = result.structuredContent as Record<string, any>;
      else {
        try { data = JSON.parse(text); } catch { data = { error: { code: "INVALID_ARGUMENTS", message: text } }; }
      }
    }
    const shown = typeof args.shown === "string" ? args.shown : undefined;
    const note = hooks.after({ name, args, ok, data, summary: summarize(name, args, ok, data, shown) });
    return note ? { ...data, ...note } : data;
  };

  const { tools: listed } = await client.listTools();
  const tools: ToolSet = Object.fromEntries(listed.map((tool) => [tool.name, dynamicTool({
    description: tool.description,
    inputSchema: jsonSchema(tool.inputSchema as Parameters<typeof jsonSchema>[0]),
    execute: (args) => {
      const next = queue.then(() => run(tool.name, (args ?? {}) as Record<string, unknown>));
      queue = next.catch(() => undefined);
      return next;
    },
  })]));
  return { tools, close: () => client.close() };
}
