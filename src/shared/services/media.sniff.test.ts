import { test } from "node:test";
import assert from "node:assert/strict";
import { matchesDeclaredType } from "./media.service.js";

const pad = (head: number[] | string) => Buffer.concat([typeof head === "string" ? Buffer.from(head, "latin1") : Buffer.from(head), Buffer.alloc(32)]);

test("an upload's first bytes must agree with the type it claims", () => {
  assert.ok(matchesDeclaredType(pad([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg"));
  assert.ok(matchesDeclaredType(pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image/png"));
  assert.ok(matchesDeclaredType(pad("GIF89a"), "image/gif"));
  assert.ok(matchesDeclaredType(pad("RIFF\0\0\0\0WEBPVP8 "), "image/webp"));
  assert.ok(matchesDeclaredType(pad("\0\0\0\x20ftypavif"), "image/avif"));
  assert.ok(matchesDeclaredType(pad("\0\0\0\x18ftypisom"), "video/mp4"));
  assert.ok(matchesDeclaredType(pad("%PDF-1.7"), "application/pdf"));
});

test("a web page or a script with a friendly label is refused", () => {
  const html = pad("<!doctype html><script>alert(1)</script>");
  for (const type of ["image/jpeg", "image/png", "image/gif", "image/webp", "image/avif", "video/mp4", "application/pdf"]) {
    assert.equal(matchesDeclaredType(html, type), false, type);
  }
  assert.equal(matchesDeclaredType(pad("<svg xmlns='http://www.w3.org/2000/svg' onload='x()'>"), "image/png"), false);
  assert.equal(matchesDeclaredType(pad("GIF89a"), "image/svg+xml"), false, "types off the list never match");
  assert.equal(matchesDeclaredType(Buffer.from("GIF89a"), "image/gif"), false, "too short to be a real file");
});
