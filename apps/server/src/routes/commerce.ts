import { Router } from "express";
import { z } from "zod";
import { currentUser, requireUser } from "../auth/middleware.ts";
import type { Db } from "../db/client.ts";
import { getMenu, searchFilters, searchRestaurants } from "../services/catalogue.ts";
import { addToCart, clearCart, MAX_QUANTITY, setQuantity, viewCart } from "../services/cart.ts";
import { cancelOrder, getOrder, listOrders, placeOrder, previewOrder } from "../services/orders.ts";

/** Query strings carry only text, so turn numeric and list filters into the types the search expects. */
const searchQuery = z.record(z.string(), z.unknown()).transform((query) => {
  const out: Record<string, unknown> = { ...query };
  for (const key of ["maxPrice", "minRating", "maxEtaMinutes", "minSpice", "maxSpice", "limit"]) {
    const value = out[key];
    if (typeof value === "string" && value.trim()) out[key] = Number(value);
  }
  if (typeof out.excludeAllergens === "string") out.excludeAllergens = out.excludeAllergens.split(",");
  return out;
}).pipe(searchFilters);

const addBody = z.object({
  dishId: z.string(),
  quantity: z.number().int().min(1).max(MAX_QUANTITY).default(1),
  replaceCart: z.boolean().default(false),
});
const quantityBody = z.object({ quantity: z.number().int().min(0).max(MAX_QUANTITY) });
const placeBody = z.object({ confirmationId: z.string() });

export function commerceRoutes(db: Db) {
  const router = Router();
  router.use(["/restaurants", "/cart", "/orders"], requireUser(db));

  router.get("/restaurants", async (req, res) => {
    res.json(await searchRestaurants(db, currentUser(res), searchQuery.parse(req.query)));
  });
  router.get("/restaurants/:id/menu", async (req, res) => {
    res.json(await getMenu(db, currentUser(res), req.params.id));
  });

  router.get("/cart", async (_req, res) => void res.json(await viewCart(db, currentUser(res))));
  router.delete("/cart", async (_req, res) => void res.json(await clearCart(db, currentUser(res))));
  router.post("/cart/items", async (req, res) => {
    res.json(await addToCart(db, currentUser(res), addBody.parse(req.body)));
  });
  router.put("/cart/items/:dishId", async (req, res) => {
    const { quantity } = quantityBody.parse(req.body);
    res.json(await setQuantity(db, currentUser(res), req.params.dishId, quantity));
  });

  router.post("/orders/preview", async (_req, res) => void res.json(await previewOrder(db, currentUser(res))));
  router.post("/orders", async (req, res) => {
    const result = await placeOrder(db, currentUser(res), placeBody.parse(req.body).confirmationId);
    res.status(result.placed ? 201 : 200).json(result);
  });
  router.get("/orders", async (_req, res) => void res.json({ orders: await listOrders(db, currentUser(res)) }));
  router.get("/orders/:id", async (req, res) => void res.json(await getOrder(db, currentUser(res), req.params.id)));
  router.post("/orders/:id/cancel", async (req, res) => {
    res.json(await cancelOrder(db, currentUser(res), req.params.id));
  });
  return router;
}
