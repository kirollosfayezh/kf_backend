import rateLimit from "express-rate-limit";
import type { Request, Response } from "express";
import { fail } from "../http/api-response.js";

/**
 * The public endpoints take unauthenticated writes, so they need a ceiling:
 * a contact form and a chat widget are the two things bots find first.
 * Limits are per client address and per window. They count every request on
 * the routes they guard, reads included, unless a limiter says otherwise.
 *
 * Note these counters live in memory, so they are per Render instance. That is
 * fine at one instance; if the service is ever scaled out, move the store to
 * Redis rather than raising the limits.
 */

function limitReached(_req: Request, res: Response): void {
  fail(res, 429, "RATE_LIMITED", "Too many requests. Please wait a moment and try again.");
}

/** Lead submissions: generous enough for a real person retrying, useless for a bot. */
export const leadsRateLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limitReached,
});

/** Newsletter sign-ups: same shape as leads — one address per person, a few retries at most. */
export const newsletterRateLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limitReached,
});

/** Chat messages: a real conversation is chatty, so this is much higher. */
export const chatRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limitReached,
});

/** Quote links: a person clicks a few times; a script guessing tokens does not get far. */
export const salesRateLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limitReached,
});

/**
 * Booking a call. Looking at the free slots is cheap and common (the page
 * reloads them), so only the bookings themselves are counted: a person books
 * once, maybe twice; a script that wants to fill the calendar gets five an hour.
 */
export const bookingsRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === "GET",
  handler: limitReached,
});

/**
 * The dashboard's own API. Generous — a busy screen polls and saves a lot —
 * but a stolen token cannot be used to hammer the database or scrape it at
 * machine speed.
 */
export const adminRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limitReached,
});

/** Login attempts, to blunt credential stuffing against the admin account. */
export const loginRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: limitReached,
});

/** Analytics beacons: batched, so this is per batch rather than per event. */
export const analyticsRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limitReached,
});

/**
 * The Google Ads script: one run is a handful of requests, once a day. The
 * ceiling is for whoever is guessing at the sync key, not for the script.
 */
export const integrationsRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limitReached,
});

/**
 * The public reads had no ceiling at all, so one address in a loop could keep
 * the database (or the photo bucket) busy for as long as it liked. Each kind
 * gets its own counter, so a page full of photos cannot use up the allowance
 * its text needs. The numbers are high on purpose: a mobile carrier can put
 * many phones behind one address, and these are there for loops, not readers.
 */
const readLimit = (limit: number) =>
  rateLimit({ windowMs: 60 * 1000, limit, standardHeaders: true, legacyHeaders: false, handler: limitReached });

/** Site content, SEO defaults and translations: about a dozen requests a page view. */
export const publicReadRateLimit = readLimit(300);
/** Stored photos. A gallery page asks for dozens at once; browsers then keep them for a year. */
export const publicFilesRateLimit = readLimit(600);
/**
 * Demo pages. Visitors reach these through the site, whose proxy is the
 * address seen here, so this counter is shared by everyone it forwards; the
 * site's own per-visitor page limit is what bounds one person there.
 */
export const publicDemosRateLimit = readLimit(240);

/**
 * Reel likes, reads and writes together. The site asks for the counts once a
 * visit and sends one request per like, so sixty a minute is far more than a
 * person produces.
 */
export const reelsRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  handler: limitReached,
});

/**
 * Likes themselves. There are no accounts, so nothing stops a script from
 * inventing a new browser id for every request: what bounds it is how many
 * likes one address may send. Twenty a minute and a hundred and fifty a day
 * is every reel on the site liked, unliked and liked again by one person.
 */
export const reelLikeWriteRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method !== "POST",
  handler: limitReached,
});

export const reelLikeDailyRateLimit = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  limit: 150,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method !== "POST",
  handler: limitReached,
});
