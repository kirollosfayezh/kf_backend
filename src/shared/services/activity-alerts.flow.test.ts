import { test } from "node:test";
import assert from "node:assert/strict";
import { repos } from "../../repositories/index.js";
import { recordEvents } from "./analytics.service.js";

/**
 * End to end through the analytics beacon: a session start and a WhatsApp tap
 * reach Telegram (Bot API faked), and neither lands in the dashboard's bell.
 */
test("analytics beacon: a new visit and a WhatsApp tap are sent to Telegram only", async (t) => {
  const sent: string[] = [];
  const bell: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body).text);
    return new Response("{}", { status: 200 });
  });
  t.mock.method(repos.crmSettings, "get", async () => ({ telegram: { enabled: true, botToken: "T", chatId: "C", events: {} } }));
  t.mock.method(repos.notifications, "create", async (n: unknown) => void bell.push(n));
  t.mock.method(repos.visitors, "touch", async () => {});
  t.mock.method(repos.analytics, "record", async (events: unknown[]) => events.length);
  t.mock.method(repos.visitors, "get", async (vid: string) =>
    vid === "visitor-back-1"
      ? { visitorId: vid, sessions: 3, lastSeenAt: new Date(Date.now() - 2 * 3600_000).toISOString(), country: "SA", lastTouch: { gclid: "g", utmTerm: "شركة برمجة" } }
      : null,
  );

  await recordEvents(
    [
      { type: "session", visitorId: "visitor-new-1", timezone: "Africa/Cairo", lang: "ar", touch: { gclid: "g1", utmTerm: "شركة تصميم مواقع", landingPath: "/ar/services/web-development" } },
      { type: "pageview", visitorId: "visitor-new-1", path: "/ar/services/web-development", device: "mobile" },
      { type: "session", visitorId: "visitor-back-1", timezone: "Asia/Riyadh" },
      { type: "click", visitorId: "visitor-back-1", path: "/ar/saudi-arabia", label: "footer.whatsapp" },
      { type: "click", visitorId: "visitor-back-1", path: "/ar/saudi-arabia", label: "hero.start-project" },
    ],
    { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1" },
  );
  // The alerts go out after the beacon has been answered.
  for (let i = 0; i < 20 && sent.length < 3; i++) await new Promise((r) => setTimeout(r, 10));

  assert.equal(sent.length, 3, sent.join("\n---\n"));
  assert.match(sent[0], /New visitor/);
  assert.match(sent[0], /Egypt/);
  assert.match(sent[0], /Google Ads — keyword «شركة تصميم مواقع»/);
  assert.match(sent[0], /Landed on \/ar\/services\/web-development/);
  assert.match(sent[1], /Returning visitor \(visit 4\)/);
  assert.match(sent[2], /WhatsApp tap/);
  assert.match(sent[2], /\/ar\/saudi-arabia/);
  assert.equal(bell.length, 0, "site activity never goes to the dashboard bell");
});

test("analytics beacon: crawlers and switched-off alerts send nothing", async (t) => {
  const sent: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body).text);
    return new Response("{}", { status: 200 });
  });
  t.mock.method(repos.crmSettings, "get", async () => ({ telegram: { enabled: true, botToken: "T", chatId: "C", events: { visitor: false } } }));
  t.mock.method(repos.visitors, "touch", async () => {});
  t.mock.method(repos.analytics, "record", async (events: unknown[]) => events.length);
  t.mock.method(repos.visitors, "get", async () => null);

  await recordEvents([{ type: "session", visitorId: "visitor-one-1" }, { type: "click", visitorId: "visitor-one-1", path: "/", label: "nav.phone" }], {
    userAgent: "Googlebot/2.1 (+http://www.google.com/bot.html)",
  });
  await recordEvents([{ type: "session", visitorId: "visitor-two-2" }], { userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/130" });
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(sent, [], "bot ignored; visitor alerts switched off");
});
