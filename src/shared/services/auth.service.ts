import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { SignOptions } from "jsonwebtoken";
import { randomBytes } from "node:crypto";
import { env, PUBLIC_DEFAULT_PASSWORD } from "../../config/env.js";
import { repos } from "../../repositories/index.js";
import { disconnectAdmins } from "../../realtime/io.js";
import { AppError } from "../errors/app-error.js";
import { parseUserAgent } from "../tracking.js";
import { notify } from "./notify.service.js";
import {
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  matchTotp,
  normalizeRecoveryCode,
  otpauthUrl,
} from "./totp.js";
import type { AdminUser } from "../types/index.js";
import type { WithId } from "../../repositories/types.js";

/**
 * Dashboard sign-in.
 *
 * The source of this API is public, and so is the admin's email address, so
 * the design assumes an attacker knows both:
 * - a password alone is not enough once two-step sign-in is on (TOTP, with
 *   one-time recovery codes for a lost phone);
 * - a token names the `tokenVersion` it was issued under and is checked
 *   against the account on every request, so a password change or "sign out
 *   all devices" cancels every older token at once — not in a day's time;
 * - the sensitive actions (changing the alert destination, wiping analytics,
 *   switching two-step off) ask for the password again;
 * - every sign-in, and a run of failures, is announced on Telegram.
 */

export interface AdminTokenPayload {
  sub: string;
  email: string;
  role: "admin";
  /** The account's `tokenVersion` when this token was issued. Absent on tokens from before it existed: 0. */
  tv?: number;
}

/** Where a request came from, for the security alerts. */
export interface RequestInfo {
  ip?: string;
  userAgent?: string;
}

export interface PublicAdmin {
  id: string;
  email: string;
  name: string | null;
  twoFactorEnabled: boolean;
}

export type LoginResult =
  | { token: string; user: PublicAdmin }
  /** The password was right; the second step is still owed. `challenge` lasts five minutes. */
  | { twoFactorRequired: true; challenge: string };

export const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 200;
const BCRYPT_COST = 12;
const CHALLENGE_TTL = "5m";

const wrongPassword = () => new AppError(400, "WRONG_PASSWORD", "That password is not right.");
const wrongCode = () => new AppError(400, "INVALID_CODE", "That code is not right. Check the app and try again.");

// --- Tokens ---

export function signAdminToken(payload: AdminTokenPayload): string {
  return jwt.sign(payload, env.jwtAdminSecret, {
    expiresIn: env.jwtAdminTtl,
  } as SignOptions);
}

/** Signature, expiry and role only. Use `authenticateAdmin` to also check the account. */
export function verifyAdminToken(token: string): AdminTokenPayload {
  try {
    const decoded = jwt.verify(token, env.jwtAdminSecret, { algorithms: ["HS256"] }) as AdminTokenPayload;
    if (decoded.role !== "admin") throw new Error("not an admin token");
    return decoded;
  } catch {
    throw AppError.unauthorized("Invalid or expired token");
  }
}

/**
 * The account's current token version, remembered for half a minute so a
 * dashboard screen firing ten requests costs one lookup. Every change to the
 * version in this process clears the entry, so a cancelled token stops working
 * on the very next request.
 */
const SESSION_CACHE_MS = 30_000;
const sessionCache = new Map<string, { tv: number; at: number }>();

async function currentTokenVersion(id: string): Promise<number | null> {
  const hit = sessionCache.get(id);
  if (hit && Date.now() - hit.at < SESSION_CACHE_MS) return hit.tv;
  const user = await repos.adminUsers.get(id);
  if (!user) {
    sessionCache.delete(id);
    return null;
  }
  const tv = user.tokenVersion ?? 0;
  sessionCache.set(id, { tv, at: Date.now() });
  return tv;
}

/** Test seam: forget what is cached. */
export function _clearSessionCache(): void {
  sessionCache.clear();
}

/** A token that is validly signed *and* still current for an account that still exists. */
export async function authenticateAdmin(token: string): Promise<AdminTokenPayload> {
  const payload = verifyAdminToken(token);
  const tv = await currentTokenVersion(payload.sub);
  if (tv === null || (payload.tv ?? 0) !== tv) throw AppError.unauthorized("Invalid or expired token");
  return payload;
}

/** Cancels every token of this account, here and on every open dashboard. */
async function revokeSessions(id: string): Promise<number> {
  const tv = await repos.adminUsers.bumpTokenVersion(id);
  sessionCache.set(id, { tv, at: Date.now() });
  disconnectAdmins();
  return tv;
}

function publicAdmin(user: WithId<AdminUser>): PublicAdmin {
  return { id: user.id, email: user.email, name: user.name ?? null, twoFactorEnabled: !!user.totpEnabled };
}

function sessionFor(user: WithId<AdminUser>, tv = user.tokenVersion ?? 0) {
  const token = signAdminToken({ sub: user.id, email: user.email, role: "admin", tv });
  return { token, user: publicAdmin(user) };
}

// --- Alerts ---

function describe(info: RequestInfo): string {
  const ua = parseUserAgent(info.userAgent);
  const device = [ua.browser, ua.os].filter(Boolean).join(" on ");
  return [info.ip ? `From ${info.ip}` : "", device].filter(Boolean).join(" · ") || "Unknown device";
}

/**
 * Wrong passwords and wrong codes, per account, in a rolling quarter hour.
 * Five in a row is announced once — the per-address rate limit already slows
 * the guessing; this is so the owner *knows* it is happening. There is no
 * account lock on purpose: the email is public, so a lock would let anyone
 * keep the owner out of their own dashboard.
 */
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const FAILURE_ALERT_AT = 5;
const failures = new Map<string, { count: number; since: number; alerted: boolean }>();

function noteFailure(account: string | undefined, info: RequestInfo): void {
  const key = account ?? "(an email with no account)";
  const now = Date.now();
  let entry = failures.get(key);
  if (!entry || now - entry.since > FAILURE_WINDOW_MS) {
    entry = { count: 0, since: now, alerted: false };
    failures.set(key, entry);
  }
  entry.count += 1;
  if (entry.count >= FAILURE_ALERT_AT && !entry.alerted) {
    entry.alerted = true;
    void notify({
      type: "security",
      title: `${entry.count} failed sign-in attempts`,
      body: `Account: ${key}\n${describe(info)}\nIf this was not you, your password is being guessed. Two-step sign-in keeps them out.`,
      link: "/security",
    });
  }
}

/**
 * Wrong codes at the second step, per account. This is the one place a lock is
 * right: the step is only reachable with the correct password, so a stranger
 * cannot use it to keep the owner out — and without it six digits fall to
 * patient guessing from many addresses, which no per-address limit stops.
 * An attempt is counted *before* it is checked, so a burst of parallel guesses
 * cannot all slip past the count.
 */
const CODE_MAX_ATTEMPTS = 5;
const CODE_LOCK_MS = 15 * 60 * 1000;
const codeAttempts = new Map<string, { count: number; since: number; alerted: boolean }>();

function claimCodeAttempt(id: string): void {
  const now = Date.now();
  let entry = codeAttempts.get(id);
  if (!entry || now - entry.since >= CODE_LOCK_MS) {
    entry = { count: 0, since: now, alerted: false };
    codeAttempts.set(id, entry);
  }
  if (entry.count >= CODE_MAX_ATTEMPTS) {
    const minutes = Math.max(Math.ceil((entry.since + CODE_LOCK_MS - now) / 60_000), 1);
    throw new AppError(429, "TOO_MANY_CODES", `Too many wrong codes. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`);
  }
  entry.count += 1;
}

function noteWrongCode(user: WithId<AdminUser>, info: RequestInfo): void {
  const entry = codeAttempts.get(user.id);
  if (!entry || entry.count < CODE_MAX_ATTEMPTS || entry.alerted) return;
  entry.alerted = true;
  void notify({
    type: "security",
    title: "Sign-in codes paused for 15 minutes",
    body: `Someone entered the right password for ${user.email}, then ${CODE_MAX_ATTEMPTS} wrong codes.\n${describe(info)}\nIf this was not you, change your password now.`,
    link: "/security",
  });
}

/** Test seam: forget every counted failure. */
export function _resetFailureCounters(): void {
  failures.clear();
  codeAttempts.clear();
}

function announce(title: string, info: RequestInfo, feed = true): void {
  void notify({ type: "security", title, body: describe(info), link: "/security", feed });
}

// --- Sign-in ---

/** Compared against when the email has no account, so both failures take the same time. */
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= bcrypt.hash(randomBytes(24).toString("hex"), BCRYPT_COST));

function completeSignIn(user: WithId<AdminUser>, info: RequestInfo) {
  failures.delete(user.email);
  // Telegram only: a "you signed in" entry in the bell you are looking at is noise.
  announce("Dashboard sign-in", info, false);
  return sessionFor(user);
}

export async function login(email: unknown, password: unknown, info: RequestInfo = {}): Promise<LoginResult> {
  if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password) {
    throw AppError.badRequest("Email and password are required");
  }
  if (email.length > 200 || password.length > PASSWORD_MAX_LENGTH) throw AppError.unauthorized("Invalid credentials");

  const user = await repos.adminUsers.findByEmail(email);
  const matches = await bcrypt.compare(password, user?.passwordHash ?? (await getDummyHash()));
  if (!user || !matches) {
    noteFailure(user?.email, info);
    throw AppError.unauthorized("Invalid credentials");
  }

  if (user.totpEnabled) {
    const challenge = jwt.sign({ sub: user.id, purpose: "2fa", tv: user.tokenVersion ?? 0 }, env.jwtAdminSecret, {
      expiresIn: CHALLENGE_TTL,
    } as SignOptions);
    return { twoFactorRequired: true, challenge };
  }
  return completeSignIn(user, info);
}

/**
 * An authenticator code, or a recovery code, for an account that has two-step
 * sign-in on. A code's time-step is claimed atomically, and a recovery code is
 * removed as it is used, so neither works twice.
 */
async function acceptSecondFactor(user: WithId<AdminUser>, code: unknown): Promise<"totp" | "recovery" | null> {
  if (!user.totpEnabled || !user.totpSecret) return null;
  const step = matchTotp(user.totpSecret, code);
  if (step !== null) return (await repos.adminUsers.claimTotpStep(user.id, step)) ? "totp" : null;
  const recovery = normalizeRecoveryCode(code);
  if (recovery && (await repos.adminUsers.consumeRecoveryCode(user.id, hashRecoveryCode(recovery)))) return "recovery";
  return null;
}

/** The second step of sign-in: the challenge from `login` plus a code. */
export async function loginSecondFactor(challenge: unknown, code: unknown, info: RequestInfo = {}) {
  let claim: { sub?: string; purpose?: string; tv?: number };
  try {
    if (typeof challenge !== "string") throw new Error("no challenge");
    claim = jwt.verify(challenge, env.jwtAdminSecret, { algorithms: ["HS256"] }) as typeof claim;
    if (claim.purpose !== "2fa" || typeof claim.sub !== "string") throw new Error("not a challenge");
  } catch {
    throw AppError.unauthorized("That sign-in took too long. Enter your password again.");
  }

  const user = await repos.adminUsers.getWithSecrets(claim.sub!);
  if (!user || (user.tokenVersion ?? 0) !== (claim.tv ?? 0)) {
    throw AppError.unauthorized("That sign-in took too long. Enter your password again.");
  }

  claimCodeAttempt(user.id);
  const used = await acceptSecondFactor(user, code);
  if (!used) {
    noteWrongCode(user, info);
    throw wrongCode();
  }
  codeAttempts.delete(user.id);
  if (used === "recovery") {
    const left = Math.max((user.recoveryCodes?.length ?? 1) - 1, 0);
    announce(`A recovery code was used to sign in (${left} left)`, info);
  }
  return completeSignIn(user, info);
}

/** The signed-in account, for the dashboard — including what its Security screen shows. */
export async function getAdminById(id: string) {
  const user = await repos.adminUsers.getWithSecrets(id);
  if (!user) throw AppError.unauthorized("Account no longer exists");
  return {
    ...publicAdmin(user),
    recoveryCodesLeft: user.totpEnabled ? (user.recoveryCodes?.length ?? 0) : 0,
    passwordChangedAt: user.passwordChangedAt ?? null,
  };
}

// --- Password ---

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

/**
 * "Type your password again" before an action a stolen session must not be
 * able to take on its own. Answers 400, not 401 — a 401 would sign the
 * dashboard out for a typo.
 */
export async function assertPassword(id: string, password: unknown): Promise<WithId<AdminUser>> {
  if (typeof password !== "string" || !password) {
    throw new AppError(400, "PASSWORD_REQUIRED", "Enter your password to confirm.");
  }
  const user = await repos.adminUsers.get(id);
  if (!user) throw AppError.unauthorized("Account no longer exists");
  if (password.length > PASSWORD_MAX_LENGTH || !(await bcrypt.compare(password, user.passwordHash))) throw wrongPassword();
  return user;
}

export function assertNewPassword(next: unknown, email: string): string {
  if (typeof next !== "string" || next.length < PASSWORD_MIN_LENGTH) {
    throw AppError.badRequest(`Use at least ${PASSWORD_MIN_LENGTH} characters for the new password.`);
  }
  if (next.length > PASSWORD_MAX_LENGTH) throw AppError.badRequest("That password is too long.");
  if (next === PUBLIC_DEFAULT_PASSWORD || next.toLowerCase() === email.toLowerCase()) {
    throw AppError.badRequest("Choose a password that is not the default one or your email address.");
  }
  return next;
}

/** Changes the password and signs every other device out; this one gets a fresh token. */
export async function changePassword(id: string, current: unknown, next: unknown, info: RequestInfo = {}) {
  const user = await assertPassword(id, current);
  const password = assertNewPassword(next, user.email);
  if (password === current) throw AppError.badRequest("The new password is the same as the current one.");

  await repos.adminUsers.patch(id, {
    passwordHash: await hashPassword(password),
    passwordChangedAt: new Date().toISOString(),
  });
  const tv = await revokeSessions(id);
  announce("Dashboard password changed", info);
  return sessionFor(user, tv);
}

/** "Sign out all devices": every token issued so far stops working, this one included. */
export async function logoutAll(id: string, info: RequestInfo = {}) {
  await revokeSessions(id);
  announce("Signed out of all devices", info);
  return { ok: true as const };
}

// --- Two-step sign-in ---

/** Starts setup: a new secret the app scans. Nothing changes until `enableTotp` confirms a code from it. */
export async function beginTotpSetup(id: string) {
  const user = await repos.adminUsers.get(id);
  if (!user) throw AppError.unauthorized("Account no longer exists");
  if (user.totpEnabled) throw AppError.badRequest("Two-step sign-in is already on.");
  const secret = generateTotpSecret();
  await repos.adminUsers.patch(id, { totpPendingSecret: secret });
  return { secret, otpauthUrl: otpauthUrl(secret, user.email) };
}

function newRecoveryCodes() {
  const codes = generateRecoveryCodes();
  return { codes, hashes: codes.map(hashRecoveryCode) };
}

/** Confirms setup with the first code. Returns the recovery codes — shown once, never again. */
export async function enableTotp(id: string, code: unknown, info: RequestInfo = {}) {
  const user = await repos.adminUsers.getWithSecrets(id);
  if (!user) throw AppError.unauthorized("Account no longer exists");
  if (user.totpEnabled) throw AppError.badRequest("Two-step sign-in is already on.");
  if (!user.totpPendingSecret) throw AppError.badRequest("Start the setup again to get a new QR code.");

  const step = matchTotp(user.totpPendingSecret, code);
  if (step === null) throw wrongCode();

  const { codes, hashes } = newRecoveryCodes();
  await repos.adminUsers.patch(
    id,
    { totpSecret: user.totpPendingSecret, totpEnabled: true, totpLastStep: step, recoveryCodes: hashes },
    ["totpPendingSecret"]
  );
  announce("Two-step sign-in switched on", info);
  return { recoveryCodes: codes };
}

/** Switching it off needs the password *and* a current code (or a recovery code). */
export async function disableTotp(id: string, password: unknown, code: unknown, info: RequestInfo = {}) {
  await assertPassword(id, password);
  const user = await repos.adminUsers.getWithSecrets(id);
  if (!user?.totpEnabled) throw AppError.badRequest("Two-step sign-in is not on.");
  claimCodeAttempt(user.id);
  if (!(await acceptSecondFactor(user, code))) {
    noteWrongCode(user, info);
    throw wrongCode();
  }
  codeAttempts.delete(user.id);

  await repos.adminUsers.patch(id, { totpEnabled: false }, ["totpSecret", "totpPendingSecret", "totpLastStep", "recoveryCodes"]);
  announce("Two-step sign-in switched OFF", info);
  return { ok: true as const };
}

/** A fresh set of recovery codes; the old ones stop working. */
export async function regenerateRecoveryCodes(id: string, password: unknown, info: RequestInfo = {}) {
  const user = await assertPassword(id, password);
  if (!user.totpEnabled) throw AppError.badRequest("Two-step sign-in is not on.");
  const { codes, hashes } = newRecoveryCodes();
  await repos.adminUsers.patch(id, { recoveryCodes: hashes });
  announce("New recovery codes were created", info);
  return { recoveryCodes: codes };
}
