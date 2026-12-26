import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

const envFile = `${REPO_ROOT}.env`;
if (process.env.NODE_ENV !== "test" && existsSync(envFile)) process.loadEnvFile(envFile);

const schema = z.object({
  NODE_ENV: z.string().default("development"),
  DATABASE_URL: z.string().optional().transform((v) => v || undefined),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters (see .env.example)"),
  PORT: z.coerce.number().int().default(3000),
  /** Render only routes to servers that listen on 0.0.0.0. */
  HOST: z.string().default("0.0.0.0"),
  /** Proxies in front of the server in production. Render has 3; check:live verifies this. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(3),
  /** Without a key, everything except the Genie chat works. */
  GEMINI_API_KEY: z.string().optional().transform((v) => v || undefined),
  /** Tried in order: a busy or rate-limited model falls through to the next. */
  GEMINI_MODELS: z.string().default("gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3-flash-preview"),
  /** How long a chat may wait for model quota before giving up. */
  MODEL_MAX_WAIT_SECONDS: z.coerce.number().min(0).default(20),
  /** Simulated minutes per real minute for order progress. At 10, a 40-minute delivery takes 4 minutes. */
  ORDER_SIM_SPEED: z.coerce.number().positive().default(10),
  /** Render sets this to the public URL. The server requests it now and then so the free plan never sleeps. */
  RENDER_EXTERNAL_URL: z.string().optional().transform((v) => v || undefined),
});

export const env = schema.parse(process.env);

if (env.NODE_ENV === "production" && !env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required in production");
}
