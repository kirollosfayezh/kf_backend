import { test } from "node:test";
import assert from "node:assert/strict";
import { countryLabel, isNewVisit, sourceLabel, tapTitle } from "./activity-alerts.service.js";

test("countryLabel: flag and English name from an ISO code, nothing for junk", () => {
  assert.equal(countryLabel("EG"), "🇪🇬 Egypt");
  assert.equal(countryLabel("SA"), "🇸🇦 Saudi Arabia");
  assert.equal(countryLabel(undefined), "");
  assert.equal(countryLabel("egypt"), "");
});

test("sourceLabel: names the ad platform and the keyword the visitor typed", () => {
  assert.equal(
    sourceLabel({ gclid: "abc", utmTerm: "شركة تصميم مواقع", utmCampaign: "24509608055" }),
    "💰 Google Ads — keyword «شركة تصميم مواقع» (campaign 24509608055)",
  );
  assert.equal(sourceLabel({ fbclid: "x" }), "💰 Meta ads");
  assert.equal(sourceLabel({ referrer: "https://www.google.com/" }), "🔎 Search: google.com");
  assert.equal(sourceLabel({ referrer: "https://l.facebook.com/x" }), "👥 Social: l.facebook.com");
  assert.equal(sourceLabel(undefined), "➡️ Direct (typed the address or a saved link)");
});

test("tapTitle: only WhatsApp, phone and email controls are taps", () => {
  assert.equal(tapTitle("footer.whatsapp"), "WhatsApp tap");
  assert.equal(tapTitle("contact.phone"), "Phone call tap");
  assert.equal(tapTitle("contact.email"), "Email tap");
  assert.equal(tapTitle("whatsapp"), "WhatsApp tap");
  assert.equal(tapTitle("whatsapp.banner"), null);
  assert.equal(tapTitle("hero.start-project"), null);
  assert.equal(tapTitle(undefined), null);
});

test("isNewVisit: first visits and returns after 30 minutes, not a second tab", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  assert.equal(isNewVisit(null, now), true);
  assert.equal(isNewVisit({ sessions: 2, lastSeenAt: "2026-12-01T11:50:00Z" }, now), false);
  assert.equal(isNewVisit({ sessions: 2, lastSeenAt: "2026-12-01T11:00:00Z" }, now), true);
});

// --- The ceiling on activity alerts ---

import { ACTIVITY_MAX_PER_WINDOW, ACTIVITY_WINDOW_MS, _resetActivityGate, admitActivityAlert } from "./activity-alerts.service.js";

test("activity gate: the first alerts of a window pass, the rest are held and counted", () => {
  _resetActivityGate();
  const t0 = 1_800_000_000_000;
  for (let i = 0; i < ACTIVITY_MAX_PER_WINDOW; i++) {
    assert.deepEqual(admitActivityAlert(t0 + i), { allow: true, justPaused: false, heldBefore: 0 });
  }
  // The one that hits the ceiling says so once; the flood after it is silent.
  assert.deepEqual(admitActivityAlert(t0 + 100), { allow: false, justPaused: true, heldBefore: 0 });
  for (let i = 0; i < 500; i++) {
    assert.deepEqual(admitActivityAlert(t0 + 200 + i), { allow: false, justPaused: false, heldBefore: 0 });
  }
  // A new window: alerts flow again, and the first one reports what was held.
  assert.deepEqual(admitActivityAlert(t0 + ACTIVITY_WINDOW_MS), { allow: true, justPaused: false, heldBefore: 501 });
  assert.deepEqual(admitActivityAlert(t0 + ACTIVITY_WINDOW_MS + 1), { allow: true, justPaused: false, heldBefore: 0 });
  _resetActivityGate();
});
