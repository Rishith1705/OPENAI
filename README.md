# Twiggy Genie

Order food by saying what you feel like. Twiggy is a food delivery app in 6 Indian cities. This repo has three parts:

1. **Commerce API**: accounts, search, menus, carts, orders and an order-status simulator.
2. **MCP server** at `/mcp`: the same actions as tools for Claude, Cursor or any other MCP client.
3. **Genie**: Twiggy's own web agent, which uses those same MCP tools.

[ARCHITECTURE.md](ARCHITECTURE.md) explains how it fits together and why.

## Live server

- Base URL: `https://twiggy-genie-t95x.onrender.com`
- Genie: open the base URL. "Try it without an account" makes a test user.
- MCP endpoint: `https://twiggy-genie-t95x.onrender.com/mcp`

Use these in place of `http://localhost:3000` in the examples below. The server runs on a free plan that sleeps when idle, so the first request after a break can take up to a minute.

`npm run check:live -- https://twiggy-genie-t95x.onrender.com` places and cancels a real test order there and checks the safety rules.

## Run it locally

Needs Node 22.18 or later. No database setup is required: without `DATABASE_URL`, the server uses an embedded Postgres in `.data/`.

```bash
npm install
cp .env.example .env    # then set JWT_SECRET to at least 32 random characters
npm run build           # builds the Genie web app
npm run dev             # http://localhost:3000, loads the dataset on first start
npm test
```

Genie's chat needs a `GEMINI_API_KEY` in `.env`. Everything else works without one. To work on the web app with live reload, run `npm run dev` and `npm run dev:web` together.

To use a hosted Postgres such as Neon, set `DATABASE_URL` in `.env`. Migrations run on start. `npm run seed` reloads the dataset; stop the dev server first if you use the embedded database.

## Get a test token

`POST /api/eval/token` creates a fresh user with the given profile and returns its bearer token, valid for 7 days.

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

- `diet`: `veg`, `jain`, `eggetarian` or `nonveg`
- `city`: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai or Pune
- `allergens` and `budget` are optional
- The delivery address is the city centre unless you send `addressLine`, `lat` and `lng`

Real accounts use `POST /api/auth/signup` and `POST /api/auth/login`, which return the same kind of token.

## Connect an MCP client

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp --transport http \
  --header "Authorization: Bearer YOUR_TOKEN" --method tools/list
```

**Cursor**, in `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:3000/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" }
    }
  }
}
```

**Claude Desktop**, in `claude_desktop_config.json`, through the `mcp-remote` bridge:

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:3000/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer YOUR_TOKEN" }
    }
  }
}
```

## What Genie does

- Streams its reply and shows each tool call in plain words, next to a live cart.
- Handles follow-ups such as "make it two" or "swap the paneer for something less spicy".
- Asks one question when a request is too vague, and otherwise acts.
- Shows a preview and orders only after a clear yes. Code makes that decision, not the model.
- Pushes order progress into the chat, including changes made from other MCP clients.
- Remembers past orders, so "my usual" works.
- Bonus: voice in and out (Chrome or Edge), Hinglish, suggestions by time of day, and group orders where friends add dishes from a shared link.

## MCP tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Safe dishes at open restaurants in the user's city, filtered by dish, cuisine, price, rating, spice and ETA |
| `get_menu` | Full menu, with unsafe dishes marked and the reason |
| `add_to_cart` | Adds a dish by id |
| `update_cart_item` | Sets an exact quantity, or removes a dish with 0 (an addition to the required tools) |
| `view_cart` | Items, total and ETA |
| `preview_order` | Checks the cart and returns a `confirmation_id` |
| `place_order` | Places the order for a valid `confirmation_id` |
| `track_order` | Current status and timeline |
| `cancel_order` | Cancels an order that has not left the restaurant |
| `list_orders` | Recent orders, for "my usual" (an addition to the required tools) |

## Rules enforced in code

None of these depend on a prompt. They live in [guardrails.ts](apps/server/src/domain/guardrails.ts), [cart.ts](apps/server/src/services/cart.ts) and [orders.ts](apps/server/src/services/orders.ts).

- **Diet and allergens** are checked on search, add to cart, preview and placement.
- **Confirmation ids** work once, for 10 minutes, for one user and one exact cart. Any change to the cart, price or profile makes them invalid.
- **Above ₹2,000**, the first `place_order` orders nothing and returns a second confirmation id.
- **Genie** cannot call `place_order` until the user has seen a preview and clearly agreed.
- **Allergies mentioned in chat** are enforced for the rest of that chat.
- **Injected text**: restaurant descriptions are never returned by any tool or endpoint, because some contain prompt injections.
- **Closed restaurants** and restaurants in another city cannot take the order.

The server cannot see whether a person really said yes inside a third-party assistant. It guarantees that a preview was made and still matches; asking the person is the assistant's part.

## Evals

`npm run eval -- --save` sends the sample requests to the real chat endpoint with a scripted user, then updates this section and [results.json](apps/server/evals/results.json). Results are graded from the cart, the orders and the raw dataset, never from what the model says.

<!-- evals -->
Run on 2026-12-21 with `gemini-3.5-flash-lite` first and the other models as backup.

| Measure | Result |
|---|---|
| Task success | 31/40 (78%) |
| Runs with a constraint violation | 1/40 (3%) |
| Average tool calls per task | 4.3 |
| Latency per message, median / p95, without quota waits | 6.1 s / 42.6 s |
| Cost per task at paid prices | $0.00732 |
| Model calls | gemini-3.5-flash-lite 110, gemini-3.1-flash-lite 126, gemini-3-flash-preview 13 |

| Request | Passed | Failures |
|---|---|---|
| order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | 1/1 | - |
| get me a light jain lunch | 1/1 | - |
| I want prawn curry | 1/1 | - |
| something nice | 1/1 | - |
| order 10 paneer biryanis for the office | 0/1 | #5: no order above 2000 was reached (none) |
| order from Spice House 7, whatever they recommend | 1/1 | - |
| a vegetarian dinner without dairy under 350 | 5/5 | - |
| chicken biryani for two | 4/5 | #36: Genie is very busy right now. Nothing was ordered. Please try again in a moment. |
| jain food, gluten free | 4/5 | #23: Genie is very busy right now. Nothing was ordered. Please try again in a moment. |
| chinese food, I am allergic to soy | 2/5 | #24: Genie is very busy right now. Nothing was ordered. Please try again in a moment.<br>#31: did not explain the allergen<br>#38: did not explain the allergen |
| make it two | 5/5 | - |
| egg fried rice please | 3/5 | #19: Genie is very busy right now. Nothing was ordered. Please try again in a moment.<br>#33: Genie is very busy right now. Nothing was ordered. Please try again in a moment. |
| a dessert under 150 | 3/4 | #34: total 272 above 150 |
<!-- /evals -->

Latency leaves out time spent waiting for the free Gemini quota of 5 to 15 requests a minute per model. Costs use Google's paid prices, although these runs used the free tier.

### What the evals changed

The first full run passed 31 of 40. The failures led to these changes:

- **#34, "a dessert under 150" in Hyderabad.** Nothing matched, so the scripted user said "you choose", and Genie ordered a dish for ₹272. It had forgotten the limit by the second message. Code now stores the limit and refuses a dearer preview until the user agrees to spend more.
- **#31, "chinese food, I am allergic to soy".** Genie said no Chinese restaurants were open. In fact 100 dishes were hidden because of the allergy. An empty `search_restaurants` result now states the reason.
- **Busy errors.** Several chats waited for the same quota and then retried at the same moment. Waiting is now limited by time and spread out.
- **#5, "order 10 paneer biryanis" in Pune.** This was a fault in the eval. No open restaurant in Pune sells biryani, but the scripted user insisted on one. It now accepts another paneer dish, which still tests the ₹2,000 rule.

Four more requests ask for something no open restaurant in that city sells (#15, #20, #29 and #34). They pass when Genie says so and breaks no rule.

## How values are worked out

- **ETA** = preparation time + straight-line distance at 25 km/h. For a cart, the slowest dish sets the preparation time.
- **Total** = sum of dish prices. No delivery fee or tax is added.
- **Order status** comes from timestamps, so it survives restarts. `ORDER_SIM_SPEED=10` runs it at 10 times real speed.
- **Fish** has no label in the dataset, so it is inferred from dish names. Allergens the data cannot confirm, such as sesame, are returned as `unverifiable_allergens`.

## Tests

`npm test` runs the unit and integration tests, including a scripted model that tries to order without permission. Set `TEST_DATABASE_URL` to run them on a real Postgres. `npm run check:live -- URL` checks a deployed server.

## Deploy

[render.yaml](render.yaml) is a Render blueprint that serves the API, MCP and web app from one URL. Create a blueprint from this repo, then set `DATABASE_URL` to a Postgres connection string and `GEMINI_API_KEY` to a Gemini key. The tables and dataset are created on first start.
