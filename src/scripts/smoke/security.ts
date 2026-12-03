import { io as ioClient } from "socket.io-client";
import { check, waitForEvent } from "./harness.js";
import type { Smoke } from "./harness.js";
import { adminHeaders } from "./auth.js";
import { totpNow } from "../../shared/services/totp.js";

const EMAIL = "smoke@kftech.solutions";
const PASSWORD = "SmokeTest123!";
const NEW_PASSWORD = "a much longer smoke passphrase";

/**
 * The dashboard account's own defences, over real HTTP and a real socket:
 * what a stolen session can and cannot do, two-step sign-in end to end, and
 * that changing the password or signing out everywhere really ends sessions.
 *
 * Runs after every other section — it ends by cancelling the run's admin token.
 */
export async function securitySection(ctx: Smoke) {
  const { base, authHeaders: sharedHeaders, token } = ctx;
  const code = (res: { body: any }) => res.body?.errors?.[0]?.code;

  // The login limiter counts failures per address (10 in 15 minutes), and this
  // section fails on purpose far more often than that. The server trusts one
  // proxy hop, so each group of checks arrives "from" its own address — which
  // is also how production tells visitors apart behind its proxy.
  let address = 0;
  const nextVisitor = () => void (address += 1);
  const from = () => ({ "x-forwarded-for": `203.0.113.${address}` });
  const call: Smoke["call"] = (path, init = {}) => ctx.call(path, { ...init, headers: { ...(init.headers as Record<string, string>), ...from() } });
  const post: Smoke["post"] = (path, body, headers = { "content-type": "application/json" }) => ctx.post(path, body, { ...headers, ...from() });
  const authHeaders = sharedHeaders;
  nextVisitor();
  console.log("\nAccount security");

  // --- Requests that are not what they claim ---

  const brokenJson = await call("/api/admin/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: '{"email":"smoke@kftech.solutions","password":"SmokeTest123!"',
  });
  check("a malformed request body is a 400, not a 500", brokenJson.status === 400 && code(brokenJson) === "BAD_REQUEST", brokenJson);

  const objectLogin = await post("/api/admin/auth/login", { email: { $ne: "" }, password: { $ne: "" } });
  check("objects in place of an email and password are refused", objectLogin.status === 400, objectLogin);

  const forged = await call("/api/admin/auth/me", { headers: adminHeaders("eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4Iiwicm9sZSI6ImFkbWluIn0.") });
  check("an unsigned token is refused", forged.status === 401, forged);

  nextVisitor();
  // --- A stolen session cannot rewrite documents through the edit forms ---

  const created = await post("/api/admin/content/faqs", { slug: "security-smoke", title: { en: "Original" }, published: false, order: 1 }, authHeaders);
  const id = created.body?.data?.id;
  const injected = await call(`/api/admin/content/faqs/${id}`, {
    method: "PATCH",
    headers: authHeaders,
    body: JSON.stringify({ $unset: { title: "" }, $rename: { slug: "moved" }, "title.en": "dotted", _id: "000000000000000000000000", summary: { en: "kept" } }),
  });
  const after = await call(`/api/admin/content/faqs/${id}`, { headers: authHeaders });
  check(
    "update operators and dotted paths in an edit are dropped; ordinary fields still save",
    injected.status === 200 && after.body?.data?.title?.en === "Original" && after.body?.data?.slug === "security-smoke" &&
      after.body?.data?.summary?.en === "kept" && after.body?.data?.id === id,
    after.body?.data
  );
  await call(`/api/admin/content/faqs/${id}`, { method: "DELETE", headers: authHeaders });

  const badTag = await call("/api/admin/settings", { method: "PATCH", headers: authHeaders, body: JSON.stringify({ pixels: { gtmId: "GTM-EVIL1&l=x" } }) });
  const badTagUrl = await call("/api/admin/settings", { method: "PATCH", headers: authHeaders, body: JSON.stringify({ pixels: { gtmId: "https://evil.example/gtm.js" } }) });
  const publicSettings = await call("/api/content/settings");
  check(
    "a tracking id that is not a vendor id is refused, and the site keeps the saved one",
    badTag.status === 400 && badTagUrl.status === 400 && publicSettings.body?.data?.pixels?.gtmId === "GTM-ABC1234",
    [badTag.status, badTagUrl.status, publicSettings.body?.data?.pixels?.gtmId]
  );

  const disguised = await call("/api/admin/media", {
    method: "POST",
    headers: { authorization: `Bearer ${token}` },
    body: (() => {
      const form = new FormData();
      form.append("file", new Blob(["<!doctype html><script>alert(document.domain)</script>"], { type: "image/png" }), "photo.png.html");
      return form;
    })(),
  });
  check("a web page labelled as a PNG is refused", disguised.status === 400, disguised);

  const wipeNoPassword = await post("/api/admin/analytics/reset", { confirm: "RESET" }, authHeaders);
  const wipeWrong = await post("/api/admin/analytics/reset", { confirm: "RESET", currentPassword: "nope" }, authHeaders);
  const stillThere = await call("/api/admin/analytics/summary?days=30", { headers: authHeaders });
  check(
    "wiping analytics needs the password again, and a refused wipe deletes nothing",
    wipeNoPassword.status === 400 && code(wipeNoPassword) === "PASSWORD_REQUIRED" && wipeWrong.status === 400 && code(wipeWrong) === "WRONG_PASSWORD" &&
      (stillThere.body?.data?.totals?.pageviews ?? 0) > 0,
    [code(wipeNoPassword), code(wipeWrong), stillThere.body?.data?.totals]
  );

  const diagnostics = await call("/api/admin/diagnostics/request-ip", { headers: authHeaders });
  const diagnosticsAnon = await call("/api/admin/diagnostics/request-ip");
  check(
    "the connection check is for a signed-in admin only",
    diagnostics.status === 200 && typeof diagnostics.body?.data?.ip === "string" && diagnostics.body?.data?.trustProxyHops === 1 && diagnosticsAnon.status === 401,
    [diagnostics.body?.data, diagnosticsAnon.status]
  );

  nextVisitor();
  // --- Two-step sign-in ---

  const setup = await post("/api/admin/auth/2fa/setup", {}, authHeaders);
  const secret: string = setup.body?.data?.secret;
  check("2FA setup returns a secret and an otpauth link", setup.status === 200 && /^[A-Z2-7]{32}$/.test(secret ?? "") && String(setup.body?.data?.otpauthUrl).startsWith("otpauth://totp/"), setup);

  const wrongFirst = await post("/api/admin/auth/2fa/enable", { code: "000000" }, authHeaders);
  const stillOff = await post("/api/admin/auth/login", { email: EMAIL, password: PASSWORD });
  check("a wrong first code switches nothing on", wrongFirst.status === 400 && code(wrongFirst) === "INVALID_CODE" && !!stillOff.body?.data?.token, [wrongFirst, stillOff.status]);

  // A code from the step before, so the current step is still free for sign-in below.
  const enabled = await post("/api/admin/auth/2fa/enable", { code: totpNow(secret, Date.now() - 30_000) }, authHeaders);
  const recoveryCodes: string[] = enabled.body?.data?.recoveryCodes ?? [];
  check("the first code switches it on and returns 8 recovery codes, once", enabled.status === 200 && recoveryCodes.length === 8, enabled);

  const me = await call("/api/admin/auth/me", { headers: authHeaders });
  check(
    "the account reports two-step on and never returns its secret",
    me.body?.data?.twoFactorEnabled === true && me.body?.data?.recoveryCodesLeft === 8 && !JSON.stringify(me.body).includes(secret),
    me
  );

  const step1 = await post("/api/admin/auth/login", { email: EMAIL, password: PASSWORD });
  const challenge: string = step1.body?.data?.challenge;
  check(
    "with two-step on, the password alone gives a challenge and no session",
    step1.status === 200 && step1.body?.data?.twoFactorRequired === true && !!challenge && step1.body?.data?.token === undefined,
    step1
  );
  const challengeAsToken = await call("/api/admin/leads", { headers: adminHeaders(challenge) });
  check("the challenge is not a session", challengeAsToken.status === 401, challengeAsToken);

  const wrongCode = await post("/api/admin/auth/login/2fa", { challenge, code: "123456" });
  const noChallenge = await post("/api/admin/auth/login/2fa", { challenge: "nope", code: totpNow(secret) });
  check("a wrong code, or a made-up challenge, is refused", wrongCode.status === 400 && code(wrongCode) === "INVALID_CODE" && noChallenge.status === 401, [wrongCode, noChallenge]);

  nextVisitor();
  const current = totpNow(secret);
  const step2 = await post("/api/admin/auth/login/2fa", { challenge, code: current });
  const token2: string = step2.body?.data?.token;
  const works = await call("/api/admin/leads", { headers: adminHeaders(token2) });
  check("the right code completes the sign-in", step2.status === 200 && !!token2 && works.status === 200, step2);

  const replayChallenge = (await post("/api/admin/auth/login", { email: EMAIL, password: PASSWORD })).body?.data?.challenge;
  const replay = await post("/api/admin/auth/login/2fa", { challenge: replayChallenge, code: current });
  check("the same code cannot be used twice", replay.status === 400 && code(replay) === "INVALID_CODE", replay);

  const viaRecovery = await post("/api/admin/auth/login/2fa", { challenge: replayChallenge, code: recoveryCodes[0].toLowerCase() });
  const recoveryAgain = await post("/api/admin/auth/login/2fa", {
    challenge: (await post("/api/admin/auth/login", { email: EMAIL, password: PASSWORD })).body?.data?.challenge,
    code: recoveryCodes[0],
  });
  check("a recovery code signs in once and only once", viaRecovery.status === 200 && !!viaRecovery.body?.data?.token && recoveryAgain.status === 400, [viaRecovery.status, recoveryAgain.status]);

  nextVisitor();
  // --- Ending sessions ---

  const h2 = adminHeaders(token2);
  const socket = ioClient(base, { auth: { token: token2 }, transports: ["websocket"], reconnection: false });
  await waitForEvent(socket, "connect");
  // Joining the admin room happens after the token check; give it a moment.
  await new Promise((r) => setTimeout(r, 150));
  const dropped = waitForEvent(socket, "disconnect", 4000).then(() => true, () => false);

  const wrongCurrent = await post("/api/admin/auth/password", { currentPassword: "nope", newPassword: NEW_PASSWORD }, h2);
  const tooShort = await post("/api/admin/auth/password", { currentPassword: PASSWORD, newPassword: "short" }, h2);
  const publicDefault = await post("/api/admin/auth/password", { currentPassword: PASSWORD, newPassword: "ChangeMe123!" }, h2);
  check(
    "a password change needs the current password and a real new one",
    wrongCurrent.status === 400 && code(wrongCurrent) === "WRONG_PASSWORD" && tooShort.status === 400 && publicDefault.status === 400,
    [wrongCurrent, tooShort.status, publicDefault.status]
  );

  const changed = await post("/api/admin/auth/password", { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, h2);
  const token3: string = changed.body?.data?.token;
  const [oldFirst, oldSecond, fresh] = await Promise.all([
    call("/api/admin/leads", { headers: authHeaders }),
    call("/api/admin/leads", { headers: h2 }),
    call("/api/admin/leads", { headers: adminHeaders(token3) }),
  ]);
  check(
    "changing the password ends every other session at once; this device gets a new one",
    changed.status === 200 && !!token3 && oldFirst.status === 401 && oldSecond.status === 401 && fresh.status === 200,
    [changed.status, oldFirst.status, oldSecond.status, fresh.status]
  );
  check("and open dashboard connections are dropped", await dropped);
  socket.close();

  nextVisitor();
  const oldPassword = await post("/api/admin/auth/login", { email: EMAIL, password: PASSWORD });
  const newPassword = await post("/api/admin/auth/login", { email: EMAIL, password: NEW_PASSWORD });
  check("the old password no longer signs in; the new one reaches the second step", oldPassword.status === 401 && newPassword.body?.data?.twoFactorRequired === true, [oldPassword.status, newPassword.body?.data]);

  const staleSocket = ioClient(base, { auth: { token: token2 }, transports: ["websocket"], reconnection: false });
  const staleDropped = await waitForEvent(staleSocket, "disconnect", 4000).then(() => true, () => false);
  check("a cancelled token cannot open a dashboard connection", staleDropped && !staleSocket.connected);
  staleSocket.close();

  nextVisitor();
  const h3 = adminHeaders(token3);
  const offWrongPassword = await post("/api/admin/auth/2fa/disable", { password: "nope", code: recoveryCodes[1] }, h3);
  const offNoCode = await post("/api/admin/auth/2fa/disable", { password: NEW_PASSWORD, code: "000000" }, h3);
  const off = await post("/api/admin/auth/2fa/disable", { password: NEW_PASSWORD, code: recoveryCodes[1] }, h3);
  const plainLogin = await post("/api/admin/auth/login", { email: EMAIL, password: NEW_PASSWORD });
  check(
    "switching two-step off needs the password and a code",
    offWrongPassword.status === 400 && offNoCode.status === 400 && off.status === 200 && !!plainLogin.body?.data?.token,
    [offWrongPassword.status, offNoCode.status, off.status, plainLogin.status]
  );

  const signOutAll = await post("/api/admin/auth/logout-all", {}, h3);
  const [afterA, afterB] = await Promise.all([
    call("/api/admin/auth/me", { headers: h3 }),
    call("/api/admin/auth/me", { headers: adminHeaders(plainLogin.body?.data?.token) }),
  ]);
  check("'sign out all devices' ends every session, this one included", signOutAll.status === 200 && afterA.status === 401 && afterB.status === 401, [signOutAll.status, afterA.status, afterB.status]);
}
