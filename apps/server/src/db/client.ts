import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import { drizzle as drizzleLite } from "drizzle-orm/pglite";
import { migrate as migrateLite } from "drizzle-orm/pglite/migrator";
import pg from "pg";
import * as schema from "./schema.ts";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export type DbHandle = { db: Db; close: () => Promise<void> };

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

/** Opens Postgres when a URL is given, otherwise an embedded Postgres, and applies migrations. */
export async function openDb(target: { url: string } | { dir: string } | "memory"): Promise<DbHandle> {
  if (typeof target === "object" && "url" in target) {
    const pool = new pg.Pool({ connectionString: target.url, max: 10 });
    // Idle connections can be dropped by the host; without a listener that would crash the process.
    pool.on("error", (err) => console.error("Postgres pool error:", err.message));
    const db = drizzlePg(pool, { schema });
    await migratePg(db, { migrationsFolder });
    return { db, close: () => pool.end() };
  }
  if (target !== "memory") mkdirSync(target.dir, { recursive: true });
  const client = target === "memory" ? new PGlite() : new PGlite(target.dir);
  const db = drizzleLite(client, { schema });
  await migrateLite(db, { migrationsFolder });
  return { db, close: () => client.close() };
}
