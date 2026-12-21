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
  // Rate limits need the visitor's address, not the proxy's. Trusting too many hops would let visitors fake it.
  if (env.NODE_ENV === "production") app.set("trust proxy", env.TRUST_PROXY_HOPS);
  app.use(express.json({ limit: "100kb" }));

  // No database query: hosts poll this every few seconds, which would keep a serverless database
  // awake and restart a healthy server whenever the database has a brief problem.
  app.get("/health", (_req, res) => void res.json({ ok: true }));
  app.use(mcpRoutes(db));
  app.use("/api", evalRoutes(db), authRoutes(db), commerceRoutes(db));
  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "No such endpoint" } });
  });
  app.use(errorHandler);
  return app;
}
