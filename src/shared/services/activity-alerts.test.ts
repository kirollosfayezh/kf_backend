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
