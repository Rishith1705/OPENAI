import { configuredModels } from "./agent/models.ts";
import { createApp } from "./app.ts";
import { openDefaultDb } from "./db/open-default.ts";
import { seedIfEmpty } from "./db/seed.ts";
import { ensureDemoUsers } from "./demo-users.ts";
import { env, REPO_ROOT } from "./env.ts";
import { keepAwake } from "./keep-awake.ts";

const { db, close } = await openDefaultDb();
await seedIfEmpty(db, `${REPO_ROOT}data`);
await ensureDemoUsers(db);
const server = createApp(db, configuredModels()).listen(env.PORT, env.HOST, (err) => {
  if (err) throw err;
  console.log(`Twiggy server on http://${env.HOST}:${env.PORT}`);
});
keepAwake(env.RENDER_EXTERNAL_URL);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => void close().then(() => process.exit(0)));
    server.closeAllConnections();
  });
}
