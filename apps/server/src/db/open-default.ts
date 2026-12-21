import { env, REPO_ROOT } from "../env.ts";
import { openDb } from "./client.ts";

export const openDefaultDb = () =>
  openDb(env.DATABASE_URL ? { url: env.DATABASE_URL } : { dir: `${REPO_ROOT}.data/pg` });
