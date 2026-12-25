# Architecture

```
 Claude, Cursor, Inspector            Browser: Genie web app             A friend's phone
            |                          | chat (SSE)  | cart, events (SSE)     | shared link
            | Streamable HTTP          v             v                        v
            |                 +------------------------------------------------------+
            |                 |  Express server (one process)                        |
            |                 |  Genie agent --- Gemini, with backup models          |
            v                 |     | MCP over an in-memory transport                |
         /mcp ----------------|---> MCP server, built per request for one user       |
                              |     |                                                |
 /api (REST) -----------------|---> services: catalogue, cart, orders, group         |
                              |     | guardrails.ts: diet, allergens, ₹2,000 limit   |
                              +-----|------------------------------------------------+
                                    v
                               Postgres (Neon)
```

Every path to an order goes through the same services and the same guardrails. Genie has no private shortcut: it is an MCP client like any other.

## Decisions and trade-offs

**The confirmation id lives in code and in the database, not in the prompt.** A prompt is a request that a model can forget or be talked out of. `place_order` checks a stored row: it must belong to this user, be unused, be younger than 10 minutes, and match the current cart version and total. A cart row lock makes simultaneous calls safe, and a unique constraint allows one order per confirmation. Any change to the cart or profile raises the cart version, which makes older confirmations useless. Prices, diet, allergens and opening status are checked again at that moment.

**Genie adds a second lock on top.** The server cannot see whether a person really agreed, but Genie's own chat can:

1. `place_order` is not in the model's tool list during normal turns.
2. It appears only when a preview was already on screen before the user's message, and [language.ts](apps/server/src/agent/language.ts) recognises the message as a clear yes. "Yes, but make it two" is not a clear yes.
3. In that turn, it is the only tool offered for the first step, and code replaces whatever id the model wrote with the id the user saw.

**Ask or act.** The prompt gives one test: is there anything to search for? A dish, cuisine, taste, budget or time means act and state the assumption. Nothing to search for, or a reference to something that does not exist, means ask one question. Code supplies the facts for that decision on every turn (cart, past orders, waiting preview, time of day), so the model does not rely on its memory.

**Injected text is removed, not argued with.** Restaurant descriptions are the only free text in the data. No service returns them, so no model ever reads them. The other protections would still hold if an injection arrived by another route.

**Needs stated in chat are enforced too.** "I'm allergic to peanuts" is read by code and added to the profile's needs for the rest of that chat. Needs can only become stricter.

**Order status is calculated.** Status comes from the time the order was placed, the preparation time and the travel time. There is no background job to crash or fall behind.

**MCP requests are stateless.** Each request carries its token and gets its own server object bound to that user. No tool takes a user id.

**One process serves everything.** It is simple to deploy and gives one URL. The limits of this are below.

## Data model

| Table | Purpose |
|---|---|
| `users`, `profiles` | Login, diet, allergens, budget, address |
| `restaurants`, `dishes` | The dataset, with inferred allergens kept apart from the original labels |
| `carts`, `cart_items` | One cart per user, one restaurant per cart, with a version number |
| `confirmations`, `orders` | Previews and the orders made from them, with copies of names and prices |
| `conversations` | Genie's chat, kept on the server so a client cannot forge an approval |
| `group_carts`, `group_items` | Shared links and who added what |

## Known limits (the cost of these trade-offs)

- Outside assistants decide for themselves when to call `place_order`. The server guarantees a valid preview, and a second confirmation above ₹2,000, but not that a person read it.
- Allergen safety is only as good as the dataset's labels. Fish is inferred from dish names. Other unlabelled allergens are reported to the user as unverifiable.
- The clear-yes check is a word list in English and Hinglish. An unusual way of agreeing makes Genie ask again, which is the safe direction.
- Weather comes from open-meteo.com. Only the city centre is sent, never a user's address, and the result is kept for 30 minutes. If it fails, suggestions work without it and it is tried again after 10 minutes. On the free Render plan open-meteo often refuses requests (HTTP 429), because many services share its outgoing address, so the live site usually shows suggestions without weather.
- Rate limits, resting models and the one-message-at-a-time rule are held in memory, so they are correct for one server instance only.
- Distance is a straight line at 25 km/h, and there are no payments, fees or taxes.
