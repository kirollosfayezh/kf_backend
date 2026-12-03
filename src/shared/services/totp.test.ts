import { test } from "node:test";
import assert from "node:assert/strict";
import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  hotp,
  matchTotp,
  normalizeRecoveryCode,
  otpauthUrl,
  totpNow,
  totpStep,
} from "./totp.js";

/** RFC 6238 appendix B, SHA-1 rows. The RFC prints 8 digits; 6 digits are their last six. */
const RFC_SECRET = Buffer.from("12345678901234567890");
const RFC_VECTORS: [number, string][] = [
  [59, "94287082"],
  [1111111109, "07081804"],
  [1111111111, "14050471"],
  [1234567890, "89005924"],
  [2000000000, "69279037"],
  [20000000000, "65353130"],
];

test("hotp matches the RFC 6238 test vectors at 8 and 6 digits", () => {
  for (const [seconds, expected] of RFC_VECTORS) {
    const step = totpStep(seconds * 1000);
    assert.equal(hotp(RFC_SECRET, step, 8), expected);
    assert.equal(hotp(RFC_SECRET, step), expected.slice(2));
  }
});

test("hotp matches the RFC 4226 counter vectors", () => {
  const expected = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
  expected.forEach((code, counter) => assert.equal(hotp(RFC_SECRET, counter), code));
});

test("base32 round-trips and matches the RFC 4648 vectors", () => {
  assert.equal(base32Encode(Buffer.from("foobar")), "MZXW6YTBOI");
  assert.equal(base32Encode(Buffer.from("fooba")), "MZXW6YTB");
  assert.equal(base32Decode("mzxw 6ytb-oi======").toString(), "foobar");
  const secret = generateTotpSecret();
  assert.match(secret, /^[A-Z2-7]{32}$/);
  assert.equal(base32Encode(base32Decode(secret)), secret);
  assert.throws(() => base32Decode("not base32 !"));
});

test("matchTotp accepts the current step and one either side, nothing further", () => {
  const secret = base32Encode(RFC_SECRET);
  const now = 1_700_000_000_000;
  const step = totpStep(now);
  assert.equal(matchTotp(secret, totpNow(secret, now), now), step);
  assert.equal(matchTotp(secret, totpNow(secret, now - 30_000), now), step - 1);
  assert.equal(matchTotp(secret, totpNow(secret, now + 30_000), now), step + 1);
  assert.equal(matchTotp(secret, totpNow(secret, now - 90_000), now), null);
  assert.equal(matchTotp(secret, totpNow(secret, now + 90_000), now), null);
});

test("matchTotp tolerates spaces and rejects anything that is not six digits", () => {
  const secret = base32Encode(RFC_SECRET);
  const now = 1_700_000_000_000;
  const code = totpNow(secret, now);
  assert.equal(matchTotp(secret, `${code.slice(0, 3)} ${code.slice(3)}`, now), totpStep(now));
  for (const bad of ["", "12345", "1234567", "abcdef", 123456, null, undefined, { $ne: "" }]) {
    assert.equal(matchTotp(secret, bad, now), null);
  }
  assert.equal(matchTotp("!!!", code, now), null);
  assert.equal(matchTotp("", code, now), null);
});

test("otpauthUrl carries the secret, the account and the issuer", () => {
  const url = otpauthUrl("JBSWY3DPEHPK3PXP", "admin@example.com");
  assert.ok(url.startsWith("otpauth://totp/KF%20Tech%20Solutions:admin%40example.com?secret=JBSWY3DPEHPK3PXP&"));
  assert.ok(url.includes("issuer=KF%20Tech%20Solutions") && url.includes("digits=6") && url.includes("period=30"));
});

test("recovery codes are unique, well formed and hash the same however they are typed", () => {
  const codes = generateRecoveryCodes();
  assert.equal(codes.length, 8);
  assert.equal(new Set(codes).size, 8);
  for (const code of codes) assert.match(code, /^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
  const [first] = codes;
  assert.equal(hashRecoveryCode(first), hashRecoveryCode(first.toLowerCase().replace("-", " ")));
  assert.notEqual(hashRecoveryCode(codes[0]), hashRecoveryCode(codes[1]));
  assert.equal(normalizeRecoveryCode("123456"), null);
  assert.equal(normalizeRecoveryCode(42), null);
});
