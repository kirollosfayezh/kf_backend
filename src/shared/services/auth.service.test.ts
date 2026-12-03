import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { env, PUBLIC_DEFAULT_PASSWORD } from "../../config/env.js";
import { repos } from "../../repositories/index.js";
import { AppError } from "../errors/app-error.js";
import {
  _clearSessionCache,
  _resetFailureCounters,
  assertNewPassword,
  authenticateAdmin,
  beginTotpSetup,
  changePassword,
  disableTotp,
  enableTotp,
  getAdminById,
  hashPassword,
  login,
  loginSecondFactor,
  logoutAll,
  regenerateRecoveryCodes,
  signAdminToken,
  verifyAdminToken,
} from "./auth.service.js";
import { hashRecoveryCode, totpNow } from "./totp.js";

const ADMIN = { sub: "admin-1", email: "admin@example.com", role: "admin" as const };

/** Asserts `fn` throws an AppError with this status (and, optionally, message or code). */
async function rejectsWith(fn: () => unknown, status: number, match?: string) {
  await assert.rejects(
    async () => fn(),
    (err: unknown) =>
      err instanceof AppError && err.statusCode === status && (match === undefined || err.message === match || err.code === match)
  );
}

type Account = Record<string, unknown> & { id: string; email: string; passwordHash: string };

/**
 * One admin account held in memory behind the repository's own methods, plus a
 * record of every alert raised — the service is exercised whole, with nothing
 * leaving the process.
 */
function fakeAccount(t: TestContext, initial: Account | null) {
  const account: Account | null = initial ? { ...initial } : null;
  const alerts: { title: string; feed?: boolean }[] = [];
  const lookups: string[] = [];
  _clearSessionCache();
  _resetFailureCounters();

  t.mock.method(repos.adminUsers, "findByEmail", async (email: string) => {
    lookups.push(email);
    return account && account.email === String(email).trim().toLowerCase() ? { ...account } : null;
  });
  const read = async (id: string) => (account && account.id === id ? { ...account } : null);
  t.mock.method(repos.adminUsers, "get", read);
  t.mock.method(repos.adminUsers, "getWithSecrets", read);
  t.mock.method(repos.adminUsers, "patch", async (_id: string, set: Record<string, unknown>, unset: string[] = []) => {
    if (!account) return;
    Object.assign(account, set);
    for (const key of unset) delete account[key];
  });
  t.mock.method(repos.adminUsers, "bumpTokenVersion", async () => {
    account!.tokenVersion = ((account!.tokenVersion as number | undefined) ?? 0) + 1;
    return account!.tokenVersion as number;
  });
  t.mock.method(repos.adminUsers, "claimTotpStep", async (_id: string, step: number) => {
    const last = account!.totpLastStep as number | undefined;
    if (last !== undefined && last >= step) return false;
    account!.totpLastStep = step;
    return true;
  });
  t.mock.method(repos.adminUsers, "consumeRecoveryCode", async (_id: string, hash: string) => {
    const codes = (account!.recoveryCodes as string[] | undefined) ?? [];
    if (!codes.includes(hash)) return false;
    account!.recoveryCodes = codes.filter((c) => c !== hash);
    return true;
  });
  // Alerts: keep the bell and Telegram out of it, but remember what was raised.
  t.mock.method(repos.notifications, "create", async (n: { title: string }) => {
    alerts.push({ title: n.title, feed: true });
    return { id: "n", ...n };
  });
  t.mock.method(repos.crmSettings, "get", async () => ({ telegram: { enabled: false, events: {} } }));

  return {
    get account() {
      return account;
    },
    alerts,
    lookups,
    /** Lets the fire-and-forget alerts land. */
    settle: () => new Promise((r) => setTimeout(r, 20)),
  };
}

const session = (result: Awaited<ReturnType<typeof login>>) => {
  assert.ok("token" in result, "expected a full session");
  return result;
};

// --- Tokens ---

test("token: a signed admin token verifies back to its payload", () => {
  const decoded = verifyAdminToken(signAdminToken(ADMIN));
  assert.equal(decoded.sub, ADMIN.sub);
  assert.equal(decoded.email, ADMIN.email);
  assert.equal(decoded.role, "admin");
  assert.ok(typeof (decoded as { exp?: number }).exp === "number", "tokens always expire");
});

test("token: one signed with another secret is a 401", async () => {
  const forged = jwt.sign(ADMIN, `${env.jwtAdminSecret}-but-not-quite`);
  await rejectsWith(() => verifyAdminToken(forged), 401, "Invalid or expired token");
});

test("token: an expired token is a 401", async () => {
  const expired = jwt.sign({ ...ADMIN, exp: Math.floor(Date.now() / 1000) - 60 }, env.jwtAdminSecret);
  await rejectsWith(() => verifyAdminToken(expired), 401);
});

test("token: a validly signed token without the admin role is a 401", async () => {
  const visitor = jwt.sign({ sub: "v", email: "v@example.com", role: "visitor" }, env.jwtAdminSecret);
  await rejectsWith(() => verifyAdminToken(visitor), 401);
});

test("token: a tampered payload is a 401", async () => {
  const [header, , signature] = signAdminToken(ADMIN).split(".");
  const payload = Buffer.from(JSON.stringify({ ...ADMIN, sub: "someone-else" })).toString("base64url");
  await rejectsWith(() => verifyAdminToken(`${header}.${payload}.${signature}`), 401);
});

test("token: 'alg: none' and other algorithms are refused", async () => {
  const unsigned = jwt.sign(ADMIN, "", { algorithm: "none" });
  await rejectsWith(() => verifyAdminToken(unsigned), 401);
  const hs512 = jwt.sign(ADMIN, env.jwtAdminSecret, { algorithm: "HS512" });
  await rejectsWith(() => verifyAdminToken(hs512), 401);
});

test("token: sessions last a day by default", () => {
  const { exp, iat } = jwt.decode(signAdminToken(ADMIN)) as { exp: number; iat: number };
  if (!process.env.JWT_ADMIN_TTL) assert.equal(exp - iat, 24 * 60 * 60);
});

// --- Sessions: a token is only as good as the account says ---

test("session: a token is checked against the account on every request", async (t) => {
  const passwordHash = await bcrypt.hash("right-password", 4);
  const fake = fakeAccount(t, { id: "admin-1", email: "admin@example.com", passwordHash });
  const { token } = session(await login("admin@example.com", "right-password"));
  assert.equal((await authenticateAdmin(token)).sub, "admin-1");

  // A token from before tokenVersion existed (no `tv`) counts as version 0.
  assert.equal((await authenticateAdmin(signAdminToken(ADMIN))).sub, "admin-1");

  await logoutAll("admin-1");
  await rejectsWith(() => authenticateAdmin(token), 401, "Invalid or expired token");
  await rejectsWith(() => authenticateAdmin(signAdminToken(ADMIN)), 401);
  assert.equal(fake.account!.tokenVersion, 1);

  // Signing in again works, under the new version.
  const again = session(await login("admin@example.com", "right-password"));
  assert.equal(verifyAdminToken(again.token).tv, 1);
  assert.equal((await authenticateAdmin(again.token)).sub, "admin-1");
});

test("session: a token for a deleted account is a 401", async (t) => {
  fakeAccount(t, null);
  await rejectsWith(() => authenticateAdmin(signAdminToken(ADMIN)), 401);
});

// --- Login ---

test("login: email and password are both required, and must be text", async (t) => {
  fakeAccount(t, null);
  for (const [email, password] of [["", "x"], ["   ", "x"], ["a@b.co", ""], [undefined, undefined], [{ $ne: "" }, { $ne: "" }], [["a@b.co"], "x"]]) {
    await rejectsWith(() => login(email, password), 400, "Email and password are required");
  }
});

test("login: the email is looked up as typed; absurdly long input never reaches bcrypt", async (t) => {
  const fake = fakeAccount(t, null);
  await rejectsWith(() => login("  Admin@Example.COM ", "pw"), 401);
  assert.deepEqual(fake.lookups, ["  Admin@Example.COM "]);
  await rejectsWith(() => login("a@b.co", "x".repeat(5000)), 401, "Invalid credentials");
  assert.equal(fake.lookups.length, 1, "no lookup for an oversized password");
});

test("login: an unknown email and a wrong password get the same 401", async (t) => {
  const passwordHash = await bcrypt.hash("right-password", 4);
  fakeAccount(t, null);
  await rejectsWith(() => login("nobody@example.com", "right-password"), 401, "Invalid credentials");
  t.mock.restoreAll();
  fakeAccount(t, { id: "admin-1", email: "admin@example.com", passwordHash });
  await rejectsWith(() => login("admin@example.com", "wrong-password"), 401, "Invalid credentials");
});

test("login: the right password returns a working token and no secrets", async (t) => {
  const passwordHash = await bcrypt.hash("right-password", 4);
  const fake = fakeAccount(t, { id: "admin-1", email: "admin@example.com", name: "Kiro", passwordHash });
  const result = session(await login("admin@example.com", "right-password", { ip: "203.0.113.9", userAgent: "Mozilla/5.0 (Macintosh) Chrome/130.0 Safari/537.36" }));
  assert.deepEqual(result.user, { id: "admin-1", email: "admin@example.com", name: "Kiro", twoFactorEnabled: false });
  assert.equal(JSON.stringify(result).includes(passwordHash), false);
  assert.equal(verifyAdminToken(result.token).sub, "admin-1");
  await fake.settle();
  // Announced on Telegram only: nothing is filed in the dashboard's bell.
  assert.deepEqual(fake.alerts, []);
});

test("login: five failures in a row raise one alert, and a success clears the count", async (t) => {
  const passwordHash = await bcrypt.hash("right-password", 4);
  const fake = fakeAccount(t, { id: "admin-1", email: "alerts@example.com", passwordHash });
  for (let i = 0; i < 7; i++) await rejectsWith(() => login("alerts@example.com", "nope"), 401);
  await fake.settle();
  assert.deepEqual(fake.alerts.map((a) => a.title), ["5 failed sign-in attempts"]);

  session(await login("alerts@example.com", "right-password"));
  for (let i = 0; i < 4; i++) await rejectsWith(() => login("alerts@example.com", "nope"), 401);
  await fake.settle();
  assert.equal(fake.alerts.length, 1, "four more is below the threshold again");
});

test("getAdminById: a deleted account can no longer use its token", async (t) => {
  fakeAccount(t, null);
  await rejectsWith(() => getAdminById("gone"), 401, "Account no longer exists");
});

// --- Passwords ---

test("hashPassword: produces a salted bcrypt hash that verifies", async () => {
  const [a, b] = await Promise.all([hashPassword("s3cret!"), hashPassword("s3cret!")]);
  assert.match(a, /^\$2[aby]\$12\$/);
  assert.notEqual(a, b, "salted");
  assert.equal(await bcrypt.compare("s3cret!", a), true);
  assert.equal(await bcrypt.compare("s3cret?", a), false);
});

test("a new password must be long, and never the public default or the email", () => {
  const bad = (value: unknown) => assert.throws(() => assertNewPassword(value, "admin@example.com"), AppError);
  bad("short");
  bad("elevenchars");
  bad(PUBLIC_DEFAULT_PASSWORD);
  bad("Admin@Example.com");
  bad(undefined);
  bad({ $ne: "" });
  bad("x".repeat(201));
  assert.equal(assertNewPassword("a much longer passphrase", "admin@example.com"), "a much longer passphrase");
});

test("changing the password needs the current one, and signs every other device out", async (t) => {
  const passwordHash = await bcrypt.hash("old-password-123", 4);
  const fake = fakeAccount(t, { id: "admin-1", email: "admin@example.com", passwordHash });
  const before = session(await login("admin@example.com", "old-password-123"));

  await rejectsWith(() => changePassword("admin-1", "wrong", "a brand new passphrase"), 400, "WRONG_PASSWORD");
  await rejectsWith(() => changePassword("admin-1", undefined, "a brand new passphrase"), 400, "PASSWORD_REQUIRED");
  await rejectsWith(() => changePassword("admin-1", "old-password-123", "short"), 400);
  await rejectsWith(() => changePassword("admin-1", "old-password-123", "old-password-123"), 400);
  assert.equal((await authenticateAdmin(before.token)).sub, "admin-1", "a refused change signs nobody out");

  const after = await changePassword("admin-1", "old-password-123", "a brand new passphrase");
  await rejectsWith(() => authenticateAdmin(before.token), 401);
  assert.equal((await authenticateAdmin(after.token)).sub, "admin-1", "this device stays signed in");
  assert.ok(fake.account!.passwordChangedAt);

  await rejectsWith(() => login("admin@example.com", "old-password-123"), 401);
  session(await login("admin@example.com", "a brand new passphrase"));
  await fake.settle();
  assert.ok(fake.alerts.some((a) => a.title === "Dashboard password changed"));
});

// --- Two-step sign-in ---

async function withTwoStep(t: TestContext) {
  const passwordHash = await bcrypt.hash("right-password", 4);
  const fake = fakeAccount(t, { id: "admin-1", email: "admin@example.com", passwordHash });
  const { secret, otpauthUrl } = await beginTotpSetup("admin-1");
  return { fake, secret, otpauthUrl };
}

test("2FA setup: nothing is switched on until a code from the new secret is confirmed", async (t) => {
  const { fake, secret, otpauthUrl } = await withTwoStep(t);
  assert.match(secret, /^[A-Z2-7]{32}$/);
  assert.ok(otpauthUrl.includes(`secret=${secret}`) && otpauthUrl.includes("admin%40example.com"));
  assert.equal(fake.account!.totpEnabled, undefined);
  session(await login("admin@example.com", "right-password"));

  await rejectsWith(() => enableTotp("admin-1", "000000"), 400, "INVALID_CODE");
  await rejectsWith(() => enableTotp("admin-1", undefined), 400, "INVALID_CODE");
  assert.equal(fake.account!.totpEnabled, undefined);

  const { recoveryCodes } = await enableTotp("admin-1", totpNow(secret));
  assert.equal(recoveryCodes.length, 8);
  assert.equal(fake.account!.totpEnabled, true);
  assert.equal(fake.account!.totpSecret, secret);
  assert.equal(fake.account!.totpPendingSecret, undefined);
  // Only hashes are stored.
  assert.deepEqual(fake.account!.recoveryCodes, recoveryCodes.map(hashRecoveryCode));
  assert.equal(JSON.stringify(fake.account).includes(recoveryCodes[0]), false);

  const me = await getAdminById("admin-1");
  assert.deepEqual({ twoFactorEnabled: me.twoFactorEnabled, recoveryCodesLeft: me.recoveryCodesLeft }, { twoFactorEnabled: true, recoveryCodesLeft: 8 });
  assert.equal(JSON.stringify(me).includes(secret), false);
  await rejectsWith(() => beginTotpSetup("admin-1"), 400);
});

test("2FA sign-in: the password alone yields a challenge, not a session", async (t) => {
  const { secret } = await withTwoStep(t);
  await enableTotp("admin-1", totpNow(secret, Date.now() - 30_000));

  const first = await login("admin@example.com", "right-password");
  assert.ok("twoFactorRequired" in first && first.twoFactorRequired);
  assert.equal("token" in first, false);
  // The challenge is not a session token, and a session token is not a challenge.
  await rejectsWith(() => authenticateAdmin(first.challenge), 401);
  await rejectsWith(() => loginSecondFactor(signAdminToken(ADMIN), totpNow(secret)), 401);
  await rejectsWith(() => loginSecondFactor("garbage", totpNow(secret)), 401);
  await rejectsWith(() => loginSecondFactor(undefined, totpNow(secret)), 401);

  await rejectsWith(() => loginSecondFactor(first.challenge, "000000"), 400, "INVALID_CODE");
  await rejectsWith(() => loginSecondFactor(first.challenge, { $gt: "" }), 400, "INVALID_CODE");

  const code = totpNow(secret);
  const done = await loginSecondFactor(first.challenge, code);
  assert.equal((await authenticateAdmin(done.token)).sub, "admin-1");
  assert.equal(done.user.twoFactorEnabled, true);

  // The same code cannot be used a second time, even inside its 30 seconds.
  const second = await login("admin@example.com", "right-password");
  assert.ok("challenge" in second);
  await rejectsWith(() => loginSecondFactor(second.challenge, code), 400, "INVALID_CODE");
});

test("2FA sign-in: a recovery code works once, and its use is announced", async (t) => {
  const { fake, secret } = await withTwoStep(t);
  const { recoveryCodes } = await enableTotp("admin-1", totpNow(secret));

  const first = await login("admin@example.com", "right-password");
  assert.ok("challenge" in first);
  const typed = recoveryCodes[0].toLowerCase().replace("-", " ");
  const done = await loginSecondFactor(first.challenge, typed);
  assert.equal((await authenticateAdmin(done.token)).sub, "admin-1");
  assert.equal((fake.account!.recoveryCodes as string[]).length, 7);

  const again = await login("admin@example.com", "right-password");
  assert.ok("challenge" in again);
  await rejectsWith(() => loginSecondFactor(again.challenge, recoveryCodes[0]), 400, "INVALID_CODE");
  await fake.settle();
  assert.ok(fake.alerts.some((a) => a.title === "A recovery code was used to sign in (7 left)"));
});

test("2FA sign-in: five wrong codes pause the second step, even for the right code, and say so once", async (t) => {
  const { fake, secret } = await withTwoStep(t);
  await enableTotp("admin-1", totpNow(secret, Date.now() - 30_000));
  const first = await login("admin@example.com", "right-password");
  assert.ok("challenge" in first);

  // All at once: a burst must not get more guesses than one at a time would.
  const burst = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => loginSecondFactor(first.challenge, String(100000 + i))));
  const codes = burst.map((r) => (r.status === "rejected" ? (r.reason as AppError).code : "signed-in"));
  assert.equal(codes.filter((c) => c === "INVALID_CODE").length, 5);
  assert.equal(codes.filter((c) => c === "TOO_MANY_CODES").length, 7);

  await rejectsWith(() => loginSecondFactor(first.challenge, totpNow(secret)), 429, "TOO_MANY_CODES");
  // A new password round does not buy more guesses.
  const again = await login("admin@example.com", "right-password");
  assert.ok("challenge" in again);
  await rejectsWith(() => loginSecondFactor(again.challenge, totpNow(secret)), 429, "TOO_MANY_CODES");
  await rejectsWith(() => disableTotp("admin-1", "right-password", totpNow(secret)), 429, "TOO_MANY_CODES");

  await fake.settle();
  assert.equal(fake.alerts.filter((a) => a.title === "Sign-in codes paused for 15 minutes").length, 1);

  // A quarter of an hour later the owner is back in.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 15 * 60 * 1000 + 1000 });
  const later = await login("admin@example.com", "right-password");
  assert.ok("challenge" in later);
  const done = await loginSecondFactor(later.challenge, totpNow(secret));
  assert.equal(done.user.twoFactorEnabled, true);
});

test("2FA sign-in: a right code clears the count, so a typo now and then never adds up", async (t) => {
  const { secret } = await withTwoStep(t);
  const start = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: start });
  await enableTotp("admin-1", totpNow(secret));
  for (let round = 1; round <= 3; round++) {
    // Each round is a later time-step: a code is good once.
    t.mock.timers.setTime(start + round * 31_000);
    const step = await login("admin@example.com", "right-password");
    assert.ok("challenge" in step);
    for (let i = 0; i < 4; i++) await rejectsWith(() => loginSecondFactor(step.challenge, "000000"), 400, "INVALID_CODE");
    await loginSecondFactor(step.challenge, totpNow(secret));
  }
});

test("2FA sign-in: a challenge dies with a sign-out-all, and after five minutes", async (t) => {
  const { secret } = await withTwoStep(t);
  await enableTotp("admin-1", totpNow(secret, Date.now() - 30_000));
  const first = await login("admin@example.com", "right-password");
  assert.ok("challenge" in first);
  const { exp, iat } = jwt.decode(first.challenge) as { exp: number; iat: number };
  assert.equal(exp - iat, 5 * 60);

  await logoutAll("admin-1");
  await rejectsWith(() => loginSecondFactor(first.challenge, totpNow(secret)), 401);
});

test("2FA off: needs the password and a current code; new recovery codes need the password", async (t) => {
  const { fake, secret } = await withTwoStep(t);
  const { recoveryCodes } = await enableTotp("admin-1", totpNow(secret, Date.now() - 30_000));

  await rejectsWith(() => regenerateRecoveryCodes("admin-1", "wrong"), 400, "WRONG_PASSWORD");
  const fresh = await regenerateRecoveryCodes("admin-1", "right-password");
  assert.equal(fresh.recoveryCodes.length, 8);
  assert.equal(fresh.recoveryCodes.some((c) => recoveryCodes.includes(c)), false, "the old set is gone");

  await rejectsWith(() => disableTotp("admin-1", "wrong", totpNow(secret)), 400, "WRONG_PASSWORD");
  await rejectsWith(() => disableTotp("admin-1", "right-password", "000000"), 400, "INVALID_CODE");
  assert.equal(fake.account!.totpEnabled, true);

  await disableTotp("admin-1", "right-password", totpNow(secret));
  assert.equal(fake.account!.totpEnabled, false);
  for (const key of ["totpSecret", "totpLastStep", "recoveryCodes"]) assert.equal(fake.account![key], undefined);
  session(await login("admin@example.com", "right-password"));
  await fake.settle();
  assert.ok(fake.alerts.some((a) => a.title === "Two-step sign-in switched OFF"));
});
