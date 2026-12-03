import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Time-based one-time codes for the dashboard's two-step sign-in — the six
 * digits an authenticator app shows (RFC 6238 over RFC 4226, HMAC-SHA1,
 * 30-second steps: the one profile every app supports).
 *
 * Written against `node:crypto` rather than pulling in a package: it is forty
 * lines of well-specified arithmetic, covered by the RFC's own test vectors.
 */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Lenient on what people type: spaces, dashes, padding and lower case are fine. */
export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=-]/g, "");
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const index = ALPHABET.indexOf(ch);
    if (index < 0) throw new Error("not base32");
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** A new 160-bit secret, base32 — what the QR code carries. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function hotp(secret: Uint8Array, counter: number, digits = TOTP_DIGITS): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", secret).update(message).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const binary =
    ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, "0");
}

export function totpStep(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
}

/** The code an app would show right now — used by tests and the local tooling. */
export function totpNow(secretBase32: string, nowMs = Date.now()): string {
  return hotp(base32Decode(secretBase32), totpStep(nowMs));
}

/**
 * The time-step a code is valid for, or null. Accepts the current step and one
 * either side (a phone clock a few seconds off, or a code typed as it rolled
 * over). The caller must then refuse a step it has already accepted, so a code
 * seen over a shoulder cannot be used a second time.
 */
export function matchTotp(secretBase32: string, code: unknown, nowMs = Date.now()): number | null {
  if (typeof code !== "string") return null;
  const typed = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(typed)) return null;
  let secret: Buffer;
  try {
    secret = base32Decode(secretBase32);
  } catch {
    return null;
  }
  if (secret.length < 10) return null;
  const current = totpStep(nowMs);
  const given = Buffer.from(typed);
  let matched: number | null = null;
  // Every candidate is computed and compared, so timing says nothing about which one matched.
  for (const step of [current - 1, current, current + 1]) {
    if (timingSafeEqual(Buffer.from(hotp(secret, step)), given)) matched = step;
  }
  return matched;
}

/** What the QR code encodes; authenticator apps read the account name and issuer from it. */
export function otpauthUrl(secretBase32: string, account: string, issuer = "KF Tech Solutions"): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_STEP_SECONDS}`;
}

/**
 * One-time recovery codes for a lost phone: 50 random bits each, shown once as
 * `XXXXX-XXXXX`. Only their SHA-256 is stored — with that much entropy a slow
 * hash adds nothing, and a fast one keeps the lookup a single indexed match.
 */
export function generateRecoveryCodes(count = 8): string[] {
  return Array.from({ length: count }, () => {
    const raw = base32Encode(randomBytes(7)).slice(0, 10);
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

export function normalizeRecoveryCode(code: unknown): string | null {
  if (typeof code !== "string") return null;
  const clean = code.toUpperCase().replace(/[\s-]/g, "");
  return /^[A-Z2-7]{10}$/.test(clean) ? clean : null;
}

export function hashRecoveryCode(code: string): string {
  const clean = normalizeRecoveryCode(code);
  return createHash("sha256").update(clean ?? code).digest("hex");
}
