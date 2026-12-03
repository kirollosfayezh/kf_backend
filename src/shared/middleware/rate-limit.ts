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
