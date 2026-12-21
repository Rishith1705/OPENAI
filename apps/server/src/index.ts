import { createApp } from "./app.ts";
import { openDefaultDb } from "./db/open-default.ts";
import { env } from "./env.ts";

const { db, close } = await openDefaultDb();
const server = createApp(db).listen(env.PORT, (err) => {
  if (err) throw err;
  console.log(`Twiggy server on http://localhost:${env.PORT}`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => void close().then(() => process.exit(0)));
    server.closeAllConnections();
  });
}
