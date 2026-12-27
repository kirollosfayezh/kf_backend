import { check } from "./harness.js";
import type { Smoke } from "./harness.js";

/**
 * Likes on the site's reels, through the real app: no account, one like per
 * browser, nothing stored that identifies a visitor, and a ceiling per address.
 */
export async function reelsSection(ctx: Smoke) {
  const { call, post, mongoose } = ctx;
  console.log("\nReel likes");
  const slug = "law-firm-website";
  const phone = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
  const laptop = "ffeeddccbbaa99887766554433221100";
  const like = (device: string, liked: unknown, s: unknown = slug) => post("/api/reels/likes", { slug: s, device, liked });

  const empty = await call("/api/reels/likes");
  check("like totals need no login and start empty", empty.status === 200 && Object.keys(empty.body?.data?.counts ?? { x: 1 }).length === 0, empty.body);

  const first = await like(phone, true);
  check("a like counts", first.status === 200 && first.body?.data?.count === 1 && first.body?.data?.liked === true, first.body);
  const repeat = await like(phone, true);
  check("the same browser cannot like twice", repeat.body?.data?.count === 1, repeat.body);
  const second = await like(laptop, true);
  check("another browser adds one", second.body?.data?.count === 2, second.body);
  const unlike = await like(phone, false);
  check("unlike takes one away", unlike.body?.data?.count === 1 && unlike.body?.data?.liked === false, unlike.body);
  const unlikeAgain = await like(phone, false);
  check("unlike twice never goes below the truth", unlikeAgain.body?.data?.count === 1, unlikeAgain.body);

  const totals = await call("/api/reels/likes");
  check("the totals show it straight away", totals.body?.data?.counts?.[slug] === 1, totals.body);

  // ---- what is kept
  const stored = await mongoose.connection.db!.collection("reelLikes").find({}).toArray();
  const keys = [...new Set(stored.flatMap((d) => Object.keys(d)))].sort().join(",");
  check(
    "a like stores the reel, a hash and a date: no IP, no raw browser id",
    stored.length === 1 && keys === "_id,createdAt,device,slug" && /^[a-f0-9]{64}$/.test(String(stored[0].device)) && !JSON.stringify(stored).includes(laptop),
    { n: stored.length, keys }
  );

  // ---- bad input
  const badSlug = await like(phone, true, "../../etc/passwd");
  const badDevice = await like("short", true);
  const badLiked = await like(phone, "yes");
  const injected = await like(phone, true, { $ne: "" });
  check(
    "bad input is refused and stores nothing",
    [badSlug, badDevice, badLiked, injected].every((r) => r.status === 400) && (await mongoose.connection.db!.collection("reelLikes").countDocuments()) === 1,
    [badSlug.status, badDevice.status, badLiked.status, injected.status]
  );

  // ---- the ceiling: 20 likes a minute from one address. Nine were sent above.
  const statuses: number[] = [];
  for (let i = 0; i < 14; i++) statuses.push((await like(`${i}`.padStart(2, "0").repeat(16), true, `flood-${i}`)).status);
  check(
    "the 21st like in a minute from one address is refused",
    statuses.slice(0, 11).every((s) => s === 200) && statuses.slice(11).every((s) => s === 429),
    statuses.join(" ")
  );
  const stillReads = await call("/api/reels/likes");
  check("reading the totals still works while likes are refused", stillReads.status === 200 && stillReads.body?.data?.counts?.[slug] === 1, stillReads.status);
}
