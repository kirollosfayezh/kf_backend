import { test } from "node:test";
import assert from "node:assert/strict";
import { safeSet } from "./safe-update.js";

test("safeSet keeps plain top-level fields", () => {
  assert.deepEqual(safeSet({ title: { en: "A" }, published: true, order: 0 }), { title: { en: "A" }, published: true, order: 0 });
});

test("safeSet drops update operators, dotted paths and identity fields", () => {
  const out = safeSet({
    $unset: { passwordHash: "" },
    $rename: { a: "b" },
    "meta.secret": 1,
    _id: "x",
    id: "y",
    __v: 3,
    slug: "ok",
  });
  assert.deepEqual(out, { slug: "ok" });
});

test("safeSet ignores non-objects and undefined values", () => {
  assert.deepEqual(safeSet(null), {});
  assert.deepEqual(safeSet("x"), {});
  assert.deepEqual(safeSet([{ a: 1 }]), {});
  assert.deepEqual(safeSet({ a: undefined, b: null }), { b: null });
});
