import { sql } from "drizzle-orm";
import express from "express";
import type { Db } from "./db/client.ts";
import { env } from "./env.ts";
import { errorHandler } from "./errors.ts";
import { authRoutes } from "./routes/auth.ts";
import { commerceRoutes } from "./routes/commerce.ts";
import { evalRoutes } from "./routes/eval.ts";
import { mcpRoutes } from "./routes/mcp.ts";

export function createApp(db: Db) {
  const app = express();
  app.disable("x-powered-by");
  // The host puts one proxy in front; rate limits need the real client address.
  if (env.NODE_ENV === "production") app.set("trust proxy", 1);
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", async (_req, res) => {
    await db.execute(sql`select 1`);
    res.json({ ok: true });
  });
  app.use(mcpRoutes(db));
  app.use("/api", evalRoutes(db), authRoutes(db), commerceRoutes(db));
  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "No such endpoint" } });
  });
  app.use(errorHandler);
  return app;
}
