import { createHash } from "node:crypto";
import { repos } from "../../repositories/index.js";
import { AppError } from "../errors/app-error.js";

/**
 * Likes on the site's reels, with no accounts.
 *
 * A like belongs to a random id the visitor's browser keeps; the same id
 * liking the same reel again changes nothing. That is honest for ordinary
 * visitors and trivial for a script to get round, so the ceiling on abuse is
 * the per-address rate limit on the route, not anything here.
 *
 * Reads are answered from memory: the counts are loaded from the database at
 * most once every `TTL_MS`, however many visitors ask, and a like updates the
 * copy in place. One address refreshing the page cannot make the database work.
 */

const TTL_MS = 30_000;
/** The site has a few dozen reels. Far above that, someone is inventing names. */
const MAX_REELS = 300;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DEVICE = /^[A-Za-z0-9_-]{16,64}$/;

let cache: { at: number; counts: Record<string, number> } | null = null;
let loading: Promise<Record<string, number>> | null = null;

/** For tests: forget what was loaded. */
export function _resetReelLikes(): void {
  cache = null;
  loading = null;
}

export async function getReelLikeCounts(now: number = Date.now()): Promise<Record<string, number>> {
  if (cache && now - cache.at < TTL_MS) return cache.counts;
  // One query, however many requests arrive while it runs.
  loading ??= repos.reelLikes
    .counts()
    .then((counts) => {
      cache = { at: Date.now(), counts };
      return counts;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

export interface ReelLikeInput {
  slug?: unknown;
  device?: unknown;
  liked?: unknown;
}

export async function setReelLike(input: ReelLikeInput): Promise<{ slug: string; liked: boolean; count: number }> {
  const slug = typeof input.slug === "string" ? input.slug : "";
  if (slug.length > 80 || !SLUG.test(slug)) throw AppError.badRequest("Unknown reel.");
  const raw = typeof input.device === "string" ? input.device : "";
  if (!DEVICE.test(raw)) throw AppError.badRequest("Invalid request.");
  if (typeof input.liked !== "boolean") throw AppError.badRequest("Invalid request.");
  const liked = input.liked;
  // Only the hash is kept: the database never holds the browser's own id.
  const device = createHash("sha256").update(raw).digest("hex");

  const counts = await getReelLikeCounts();
  if (liked && !(slug in counts) && Object.keys(counts).length >= MAX_REELS) throw AppError.badRequest("Unknown reel.");

  const changed = liked ? await repos.reelLikes.add(slug, device, new Date().toISOString()) : await repos.reelLikes.remove(slug, device);
  if (changed) {
    // The cached copy may have been reloaded while the write ran: adjust
    // whichever copy is current, so the next read is already right.
    const live = cache?.counts ?? counts;
    const next = Math.max(0, (live[slug] ?? 0) + (liked ? 1 : -1));
    if (next) live[slug] = next;
    else delete live[slug];
  }
  return { slug, liked, count: (cache?.counts ?? counts)[slug] ?? 0 };
}
