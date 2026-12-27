import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { repos } from "../../repositories/index.js";
import { serveRouter } from "../../testing/http.js";
import { _resetReelLikes } from "../../shared/services/reel-likes.service.js";
import { publicReelsRouter } from "./reels.routes.js";
import { reelLikeDailyRateLimit, reelLikeWriteRateLimit, reelsRateLimit } from "../../shared/middleware/rate-limit.js";

/**
 * Reel likes over HTTP: real router, real service, an in-memory stand-in for
 * the collection. `counts` is counted, because the point of the cache is how
 * rarely the database is asked.
 */

function fakeLikes(t: import("node:test").TestContext) {
  const rows = new Set<string>();
  const calls = { counts: 0 };
  t.mock.method(repos.reelLikes, "counts", async () => {
    calls.counts++;
    const out: Record<string, number> = {};
    for (const key of rows) {
      const slug = key.split("|")[0];
      out[slug] = (out[slug] ?? 0) + 1;
    }
    return out;
  });
  t.mock.method(repos.reelLikes, "add", async (slug: string, device: string) => {
    const key = `${slug}|${device}`;
    if (rows.has(key)) return false;
    rows.add(key);
    return true;
  });
  t.mock.method(repos.reelLikes, "remove", async (slug: string, device: string) => rows.delete(`${slug}|${device}`));
  _resetReelLikes();
  return { rows, calls };
}

const A = "device-aaaaaaaaaaaaaaaa";
const B = "device-bbbbbbbbbbbbbbbb";

test("reel likes: a like counts once per device, and can be taken back", async (t) => {
  const { rows } = fakeLikes(t);
  const api = await serveRouter(t, "/reels", publicReelsRouter);

  let res = await api.post("/reels/likes", { slug: "clinic-website-speed", device: A, liked: true });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { slug: "clinic-website-speed", liked: true, count: 1 });

  res = await api.post("/reels/likes", { slug: "clinic-website-speed", device: A, liked: true });
  assert.deepEqual(res.body.data, { slug: "clinic-website-speed", liked: true, count: 1 }, "the same device again changes nothing");

  res = await api.post("/reels/likes", { slug: "clinic-website-speed", device: B, liked: true });
  assert.equal((res.body.data as { count: number }).count, 2);

  res = await api.post("/reels/likes", { slug: "clinic-website-speed", device: A, liked: false });
  assert.deepEqual(res.body.data, { slug: "clinic-website-speed", liked: false, count: 1 });

  res = await api.post("/reels/likes", { slug: "clinic-website-speed", device: A, liked: false });
  assert.equal((res.body.data as { count: number }).count, 1, "unliking twice does not go below what is stored");

  assert.equal(rows.size, 1);
  assert.ok(![...rows][0].includes(B), "the browser's own id is not what is stored");
});

test("reel likes: the counts are read from the database once, however often they are asked for", async (t) => {
  const { calls } = fakeLikes(t);
  const api = await serveRouter(t, "/reels", publicReelsRouter);

  await api.post("/reels/likes", { slug: "law-firm-website", device: A, liked: true });
  for (let i = 0; i < 25; i++) {
    const res = await api.get("/reels/likes");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data, { counts: { "law-firm-website": 1 } });
    assert.match(res.headers.get("cache-control") ?? "", /max-age=30/);
  }
  assert.equal(calls.counts, 1, "26 requests, one database read");
});

test("reel likes: bad input is a 400 and stores nothing", async (t) => {
  const { rows } = fakeLikes(t);
  const api = await serveRouter(t, "/reels", publicReelsRouter);
  t.mock.method(console, "error", () => {});

  const bad: unknown[] = [
    {},
    { slug: "../../etc", device: A, liked: true },
    { slug: "UPPER", device: A, liked: true },
    { slug: "x".repeat(81), device: A, liked: true },
    { slug: "ok-slug", device: "short", liked: true },
    { slug: "ok-slug", device: A, liked: "yes" },
    { slug: { $ne: "" }, device: A, liked: true },
    { slug: "ok-slug", device: { $gt: "" }, liked: true },
  ];
  for (const body of bad) {
    const res = await api.post("/reels/likes", body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.success, false);
  }
  assert.equal(rows.size, 0);
});

test("reel likes: invented reel names stop at the ceiling", async (t) => {
  const { rows } = fakeLikes(t);
  const api = await serveRouter(t, "/reels", publicReelsRouter);
  t.mock.method(console, "error", () => {});

  for (let i = 0; i < 300; i++) rows.add(`made-up-${i}|x`);
  _resetReelLikes();

  let res = await api.post("/reels/likes", { slug: "made-up-300", device: A, liked: true });
  assert.equal(res.status, 400, "a 301st name is refused");
  res = await api.post("/reels/likes", { slug: "made-up-7", device: A, liked: true });
  assert.equal(res.status, 200, "a name that already exists is still fine");
  assert.equal(rows.size, 301);
});

test("reel likes: one address gets 20 likes a minute, then 429; reading still works", async (t) => {
  fakeLikes(t);
  const app = express();
  app.use(express.json());
  app.use("/reels", reelsRateLimit, reelLikeWriteRateLimit, reelLikeDailyRateLimit, publicReelsRouter);
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const like = (i: number) =>
    fetch(`${base}/reels/likes`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slug: "year-of-websites", device: `device-${String(i).padStart(16, "0")}`, liked: true }),
    });

  const statuses: number[] = [];
  for (let i = 0; i < 23; i++) statuses.push((await like(i)).status);
  assert.deepEqual(statuses.slice(0, 20), Array(20).fill(200));
  assert.deepEqual(statuses.slice(20), [429, 429, 429]);

  const blocked = await like(99);
  const body = (await blocked.json()) as { success: boolean; errors: { code: string }[] };
  assert.equal(body.errors[0].code, "RATE_LIMITED");

  const read = await fetch(`${base}/reels/likes`);
  assert.equal(read.status, 200, "a blocked liker can still see the counts");
  assert.deepEqual(((await read.json()) as { data: { counts: Record<string, number> } }).data.counts, { "year-of-websites": 20 });
});
