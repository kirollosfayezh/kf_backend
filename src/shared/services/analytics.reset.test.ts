import { test } from "node:test";
import assert from "node:assert/strict";
import { repos } from "../../repositories/index.js";
import { RESET_CONFIRMATION, resetAnalytics } from "./analytics.service.js";

test("wiping analytics needs the typed confirmation", async () => {
  for (const confirm of [undefined, "", "reset", "yes", true]) {
    await assert.rejects(resetAnalytics(confirm, "admin-1", "any-password"), /Type RESET to confirm/);
  }
  assert.equal(RESET_CONFIRMATION, "RESET");
});

test("the typed word alone is not enough: the password is asked for again", async (t) => {
  const reset = t.mock.method(repos.analytics, "reset", async () => ({ events: 0, visitors: 0 }));
  await assert.rejects(resetAnalytics("RESET", "admin-1", undefined), /Enter your password to confirm/);
  await assert.rejects(resetAnalytics("RESET", "admin-1", ""), /Enter your password to confirm/);
  assert.equal(reset.mock.callCount(), 0, "nothing was wiped");
});
