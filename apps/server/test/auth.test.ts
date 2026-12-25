import { eq } from "drizzle-orm";
import { SignJWT } from "jose";
import request from "supertest";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createApp } from "../src/app.ts";
import type { DbHandle } from "../src/db/client.ts";
import { users } from "../src/db/schema.ts";
import { DEMO_PASSWORD, DEMO_USERS, ensureDemoUsers } from "../src/demo-users.ts";
import { openTestDb } from "./helpers.ts";

let handle: DbHandle;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  handle = await openTestDb();
  app = createApp(handle.db);
});
afterAll(() => handle.close());

const signup = (email: string) => request(app).post("/api/auth/signup")
  .send({ email, password: "correct horse", name: "Asha", profile: { diet: "veg", city: "Pune" } });
const login = (email: string, password: string) =>
  request(app).post("/api/auth/login").send({ email, password });
const evalToken = (profile: object) => request(app).post("/api/eval/token").send(profile);
const me = (token: string) => request(app).get("/api/me").set("Authorization", `Bearer ${token}`);

test("sign up, log in, read profile", async () => {
  expect((await signup("Asha@Example.com")).status).toBe(201);
  const res = await login("asha@example.com", "correct horse");
  expect(res.status).toBe(200);
  const { body } = await me(res.body.token);
  expect(body).toMatchObject({ email: "asha@example.com", profile: { diet: "veg", city: "Pune" } });
  expect(JSON.stringify(body)).not.toMatch(/argon2|password/i);
});

test("passwords are stored as argon2id hashes", async () => {
  await signup("hash@example.com");
  const [row] = await handle.db.select().from(users).where(eq(users.email, "hash@example.com"));
  expect(row!.passwordHash).toMatch(/^\$argon2id\$/);
});

test("duplicate email is refused, whatever its case", async () => {
  await signup("dup@example.com");
  expect((await signup("DUP@example.com")).status).toBe(409);
});

test("wrong password and unknown email look the same", async () => {
  await signup("real@example.com");
  const wrong = await login("real@example.com", "nope");
  const unknown = await login("ghost@example.com", "nope");
  expect([wrong.status, unknown.status]).toEqual([401, 401]);
  expect(wrong.body).toEqual(unknown.body);
});

test("missing, forged, expired and unsigned tokens are refused", async () => {
  const { body } = await evalToken({ diet: "veg", city: "Pune" });
  const id = (await me(body.token)).body.id as string;
  const sign = (secret: string, exp: string | number) => new SignJWT().setProtectedHeader({ alg: "HS256" })
    .setSubject(id).setIssuer("twiggy").setIssuedAt().setExpirationTime(exp).sign(new TextEncoder().encode(secret));
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const bad = [
    await sign("another-secret-another-secret-another", "1h"),
    await sign(process.env.JWT_SECRET!, 1),
    `${part({ alg: "none" })}.${part({ sub: id, iss: "twiggy" })}.`,
    "garbage",
  ];
  for (const token of bad) expect((await me(token)).status).toBe(401);
  expect((await request(app).get("/api/me")).status).toBe(401);
  // Control: the same helper with the right secret works, so the refusals above are meaningful.
  expect((await me(await sign(process.env.JWT_SECRET!, "1h"))).status).toBe(200);
});

test("eval token creates a fresh, separate user each time", async () => {
  const profile = { diet: "eggetarian", allergens: ["peanuts", "sesame"], city: "Bengaluru", budget: 500 };
  const [a, b] = [await evalToken(profile), await evalToken(profile)];
  expect(a.status).toBe(200);
  const [ma, mb] = [await me(a.body.token), await me(b.body.token)];
  expect(ma.body.id).not.toBe(mb.body.id);
  expect(ma.body.profile).toMatchObject({
    diet: "eggetarian", allergens: ["peanut", "sesame"], unverifiableAllergens: ["sesame"],
    budget: 500, city: "Bengaluru",
  });
});

test("updating a profile changes only that user", async () => {
  const make = async () => (await evalToken({ diet: "veg", city: "Pune" })).body.token as string;
  const [a, b] = [await make(), await make()];
  const res = await request(app).put("/api/me/profile").set("Authorization", `Bearer ${a}`)
    .send({ diet: "jain", allergens: ["milk"], city: "Delhi", budget: 700, addressLine: "12 Lodhi Road" });
  expect(res.status).toBe(200);
  expect((await me(a)).body.profile).toMatchObject({ diet: "jain", allergens: ["dairy"], city: "Delhi", addressLine: "12 Lodhi Road" });
  expect((await me(b)).body.profile).toMatchObject({ diet: "veg", allergens: [], city: "Pune" });
});

test("bad input gives a clear 400", async () => {
  const res = await evalToken({ diet: "vegan", city: "Pune" });
  expect(res.status).toBe(400);
  expect(res.body.error.issues[0].path).toBe("diet");
  const broken = await request(app).post("/api/eval/token").set("Content-Type", "application/json").send("{oops");
  expect(broken.status).toBe(400);
  expect((await request(app).post("/api/eval/token")).status).toBe(400);
});

test("demo accounts are created once and can log in", async () => {
  await ensureDemoUsers(handle.db);
  await ensureDemoUsers(handle.db);
  for (const demo of DEMO_USERS) {
    const res = await login(demo.email, DEMO_PASSWORD);
    expect(res.status).toBe(200);
    expect((await me(res.body.token)).body.profile).toMatchObject({ diet: demo.profile.diet, city: demo.profile.city });
  }
  const rows = await handle.db.select().from(users).where(eq(users.email, DEMO_USERS[0].email));
  expect(rows).toHaveLength(1);
});
