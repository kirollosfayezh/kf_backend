import { test } from "node:test";
import assert from "node:assert/strict";
import { repos } from "../../repositories/index.js";
import { recordEvents } from "./analytics.service.js";
import { ACTIVITY_MAX_PER_WINDOW, _resetActivityGate } from "./activity-alerts.service.js";

const BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36";

/**
 * The beacon is public, so a script can post whatever it likes. These pin what
 * one request, and then a flood of requests, can make the server do.
 */
function harness(t: import("node:test").TestContext) {
  const sent: string[] = [];
  const profiles = new Set<string>();
  const consents: unknown[] = [];
  _resetActivityGate();
  t.mock.method(globalThis, "fetch", async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body).text);
    return new Response("{}", { status: 200 });
  });
  t.mock.method(repos.crmSettings, "get", async () => ({ telegram: { enabled: true, botToken: "T", chatId: "C", events: {} } }));
  t.mock.method(repos.notifications, "create", async () => assert.fail("activity alerts never reach the bell"));
  t.mock.method(repos.visitors, "touch", async (touch: { visitorId: string }) => void profiles.add(touch.visitorId));
  t.mock.method(repos.visitors, "get", async () => null);
  t.mock.method(repos.visitors, "setConsent", async () => {});
  t.mock.method(repos.consent, "record", async (c: unknown) => void consents.push(c));
  t.mock.method(repos.analytics, "record", async (events: unknown[]) => events.length);
  const settle = async (want: number) => {
    for (let i = 0; i < 40 && sent.length < want; i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 30));
  };
  return { sent, profiles, consents, settle };
}

test("one batch cannot invent fifty visitors: two profiles, two alerts", async (t) => {
  const { sent, profiles, settle } = harness(t);
  const batch = Array.from({ length: 50 }, (_, i) => ({ type: "session", visitorId: `forged-visitor-${i}`, timezone: "Africa/Cairo" }));
  await recordEvents(batch, { userAgent: BROWSER });
  await settle(2);
  assert.equal(profiles.size, 2);
  assert.equal(sent.length, 2, sent.join("\n---\n"));
});

test("ids that no browser makes are not stored as visitors", async (t) => {
  const { sent, profiles, settle } = harness(t);
  const written = await recordEvents(
    [
      { type: "session", visitorId: "x" },
      { type: "session", visitorId: "a".repeat(65) },
      { type: "session", visitorId: "../../etc/passwd" },
      { type: "session", visitorId: { $gt: "" } as unknown as string },
      { type: "pageview", path: "/", visitorId: "<script>alert(1)</script>" },
    ],
    { userAgent: BROWSER },
  );
  await settle(0);
  assert.equal(written, 1, "the page view is still counted, without a visitor");
  assert.equal(profiles.size, 0);
  assert.deepEqual(sent, []);
});

test("one batch records one consent choice and announces at most three taps", async (t) => {
  const { sent, consents, settle } = harness(t);
  await recordEvents(
    [
      ...Array.from({ length: 20 }, () => ({ type: "consent", visitorId: "visitor-real-1", status: "granted" })),
      ...Array.from({ length: 20 }, () => ({ type: "click", visitorId: "visitor-real-1", path: "/", label: "footer.whatsapp" })),
    ],
    { userAgent: BROWSER },
  );
  await settle(3);
  assert.equal(consents.length, 1);
  assert.equal(sent.length, 3);
});

test("a flood of requests cannot bury the owner's Telegram: alerts stop at the ceiling, with one notice", async (t) => {
  const { sent, settle } = harness(t);
  for (let i = 0; i < 60; i++) {
    await recordEvents([{ type: "session", visitorId: `flood-visitor-${i}`, timezone: "Africa/Cairo" }], { userAgent: BROWSER });
  }
  await settle(ACTIVITY_MAX_PER_WINDOW + 1);
  assert.equal(sent.length, ACTIVITY_MAX_PER_WINDOW + 1, `${sent.length} messages`);
  assert.match(sent.at(-1)!, /Visit alerts paused for a few minutes/);
  assert.equal(sent.filter((m) => /paused/.test(m)).length, 1);
  _resetActivityGate();
});
