import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "vitest";
import { keepAwake } from "../src/keep-awake.ts";

test("does nothing without a public URL", () => {
  expect(keepAwake(undefined)).toBeUndefined();
});

test("requests the public health check on a timer", async () => {
  const paths: string[] = [];
  const server = createServer((req, res) => { paths.push(req.url!); res.end("{}"); });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  const timer = keepAwake(`http://127.0.0.1:${port}`, 50)!;
  await expect.poll(() => paths.length, { timeout: 2000 }).toBeGreaterThanOrEqual(2);
  clearInterval(timer);
  server.close();
  expect(paths.every((p) => p === "/health")).toBe(true);
});
