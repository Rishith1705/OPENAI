import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Router } from "express";
import { currentUser, requireUser } from "../auth/middleware.ts";
import type { Db } from "../db/client.ts";
import { createMcpServer } from "../mcp/server.ts";

/**
 * Streamable HTTP without sessions: every request carries the token and gets its own server.
 * Nothing is kept in memory, so restarts and extra instances do not break connected clients.
 */
export function mcpRoutes(db: Db) {
  const router = Router();
  router.use("/mcp", requireUser(db));
  router.post("/mcp", async (req, res) => {
    const server = createMcpServer(db, currentUser(res));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => void server.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  router.all("/mcp", (_req, res) => {
    res.status(405).set("Allow", "POST")
      .json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Method not allowed" } });
  });
  return router;
}
