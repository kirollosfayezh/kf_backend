import { test } from "node:test";
import assert from "node:assert/strict";
import { AppError } from "../errors/app-error.js";
import { normalizeBrand } from "./settings.service.js";

const EMPTY = {
  alternateNames: { en: [], ar: [], de: [], fr: [] },
  foundingDate: "",
  founderProfiles: [],
  profiles: [],
  notAffiliatedWith: [],
};

/** Asserts `fn` throws a 400 whose message contains `fragment`. */
function rejects400(fn: () => unknown, fragment: string) {
  assert.throws(fn, (err: unknown) => err instanceof AppError && err.statusCode === 400 && err.message.includes(fragment));
}

test("normalizeBrand: a missing or empty block becomes the full empty shape", () => {
  assert.deepEqual(normalizeBrand(undefined), EMPTY);
  assert.deepEqual(normalizeBrand(null), EMPTY);
  assert.deepEqual(normalizeBrand({}), EMPTY);
  assert.deepEqual(normalizeBrand({ alternateNames: { en: ["KF Tech"] } }), {
    ...EMPTY,
    alternateNames: { ...EMPTY.alternateNames, en: ["KF Tech"] },
  });
});

test("normalizeBrand: lists are trimmed, deduplicated and emptied of blanks", () => {
  const brand = normalizeBrand({
    alternateNames: { en: [" KF Tech ", "KFTech", "KF Tech", ""], ar: ["كي إف تك"] },
    founderProfiles: ["https://github.com/kirollosfayezh", "https://github.com/kirollosfayezh", "  "],
    profiles: [" https://www.snapchat.com/add/kftechsolutions "],
    foundingDate: " 2020 ",
    notAffiliatedWith: [
      { name: " KFTECH Software Solutions ", url: "https://kftechsols.com" },
      { name: "", url: "" },
      null,
    ],
  });
  assert.deepEqual(brand, {
    alternateNames: { en: ["KF Tech", "KFTech"], ar: ["كي إف تك"], de: [], fr: [] },
    foundingDate: "2020",
    founderProfiles: ["https://github.com/kirollosfayezh"],
    profiles: ["https://www.snapchat.com/add/kftechsolutions"],
    notAffiliatedWith: [{ name: "KFTECH Software Solutions", url: "https://kftechsols.com" }],
  });
});

test("normalizeBrand: every link must be https", () => {
  rejects400(() => normalizeBrand({ profiles: ["http://clutch.co/profile/kf"] }), "https://");
  rejects400(() => normalizeBrand({ founderProfiles: ["github.com/kirollosfayezh"] }), "https://");
  rejects400(() => normalizeBrand({ profiles: ["https://example.com/a b"] }), "https://");
  rejects400(() => normalizeBrand({ notAffiliatedWith: [{ name: "X", url: "http://x.com" }] }), "https://");
  rejects400(() => normalizeBrand({ notAffiliatedWith: [{ name: "", url: "https://x.com" }] }), "name");
});

test("normalizeBrand: the founding date is a year, month or day — or blank", () => {
  assert.equal(normalizeBrand({ foundingDate: "2020-06" }).foundingDate, "2020-06");
  assert.equal(normalizeBrand({ foundingDate: "2020-06-15" }).foundingDate, "2020-06-15");
  assert.equal(normalizeBrand({ foundingDate: "" }).foundingDate, "");
  rejects400(() => normalizeBrand({ foundingDate: "twenty-twenty" }), "founding date");
  rejects400(() => normalizeBrand({ foundingDate: "2020-6" }), "founding date");
});

test("normalizeBrand: over-long lists are refused, not silently cut", () => {
  const names = Array.from({ length: 11 }, (_, i) => `Name ${i}`);
  rejects400(() => normalizeBrand({ alternateNames: { en: names } }), "at most 10");
  // Duplicates do not count toward the cap.
  assert.equal(normalizeBrand({ alternateNames: { en: [...names.slice(0, 10), "Name 0"] } }).alternateNames.en.length, 10);
  const profiles = Array.from({ length: 51 }, (_, i) => `https://example.com/${i}`);
  rejects400(() => normalizeBrand({ profiles }), "at most 50");
  rejects400(() => normalizeBrand({ founderProfiles: profiles.slice(0, 21) }), "at most 20");
});

test("normalizeBrand: a malformed block is rejected rather than coerced", () => {
  rejects400(() => normalizeBrand("KF Tech"), "object");
  rejects400(() => normalizeBrand({ alternateNames: { en: "KF Tech" } }), "list");
  rejects400(() => normalizeBrand({ profiles: [42] }), "text");
  rejects400(() => normalizeBrand({ notAffiliatedWith: "kftechsols.com" }), "list");
});

// --- Tracking ids ---

import { normalizeTracking } from "./settings.service.js";

test("normalizeTracking: real ids are kept, trimmed; blanks clear; flags become booleans", () => {
  assert.deepEqual(
    normalizeTracking({
      gtmId: " GTM-ABC1234 ",
      googleAnalyticsId: "G-4KEXMZK1WT",
      googleAdsId: "AW-123456789",
      googleAdsLabel: "AbC-D_efG-h12",
      metaPixelId: "1234567890123456",
      tiktokPixelId: "CABCDEFGHIJKLMNOPQRS",
      snapchatPixelId: "12345678-abcd-4ef0-9123-456789abcdef",
      linkedinPartnerId: "1234567",
      clarityId: "",
      linkedinConversionId: null,
      respectDnt: 1,
      consentMode: false,
      events: { lead: true, booking: 0, "bad key!": true },
    }),
    {
      gtmId: "GTM-ABC1234",
      googleAnalyticsId: "G-4KEXMZK1WT",
      googleAdsId: "AW-123456789",
      googleAdsLabel: "AbC-D_efG-h12",
      metaPixelId: "1234567890123456",
      tiktokPixelId: "CABCDEFGHIJKLMNOPQRS",
      snapchatPixelId: "12345678-abcd-4ef0-9123-456789abcdef",
      linkedinPartnerId: "1234567",
      respectDnt: true,
      consentMode: false,
      events: { lead: true, booking: false },
    },
  );
  assert.deepEqual(normalizeTracking(undefined), {});
  assert.deepEqual(normalizeTracking({}), {});
});

test("normalizeTracking: anything that is not a vendor id is refused — these fields choose a script", () => {
  const refused = (pixels: unknown) => assert.throws(() => normalizeTracking(pixels), AppError);
  refused({ gtmId: "GTM-ABC1234&l=x" });
  refused({ gtmId: "https://evil.example/gtm.js" });
  refused({ gtmId: "gtm-abc1234" });
  refused({ gtmId: "GTM-ABC1234\n<script>" });
  refused({ gtmId: { $ne: "" } });
  refused({ googleAnalyticsId: "UA-1/../x" });
  refused({ googleAdsId: "AW-12" });
  refused({ metaPixelId: "123abc" });
  refused({ tiktokPixelId: "abc/def?x=1" });
  refused({ snapchatPixelId: "id with spaces" });
  refused({ clarityId: "a.b" });
  refused("GTM-ABC1234");
  refused(["GTM-ABC1234"]);
});

test("normalizeTracking: unknown keys never reach the stored settings", () => {
  assert.deepEqual(normalizeTracking({ scriptUrl: "https://evil.example/x.js", $set: { a: 1 }, debug: true }), { debug: true });
});
