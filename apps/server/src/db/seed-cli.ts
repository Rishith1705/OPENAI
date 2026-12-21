import { REPO_ROOT } from "../env.ts";
import { openDefaultDb } from "./open-default.ts";
import { seed } from "./seed.ts";

const { db, close } = await openDefaultDb();
try {
  const counts = await seed(db, `${REPO_ROOT}data`);
  console.log(`Seeded ${counts.restaurants} restaurants and ${counts.dishes} dishes`);
} finally {
  await close();
}
