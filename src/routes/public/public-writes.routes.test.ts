import { _resetSpamTrap } from "../../shared/services/spam-trap.service.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { installFakeRepos } from "../../testing/fake-repos.js";
import { serveRouter } from "../../testing/http.js";
import { publicLeadsRouter } from "./leads.routes.js";
import { publicNewsletterRouter } from "./newsletter.routes.js";

/**
 * HTTP-level checks of the two public form endpoints: real router, real
 * schema, real service, in-memory repositories.
 */

const quiet = (t: import("node:test").TestContext) => t.mock.method(console, "error", () => {});

test("POST /leads: the Contact form's payload is stored and filed under a contact", async (t) => {
  const store = installFakeRepos(t);
  const api = await serveRouter(t, "/leads", publicLeadsRouter);

  const res = await api.post("/leads", {
    source: "contact",
    name: "  Test Visitor ",
    email: " visitor@example.com ",
    phone: "+20 101 234 5678",
    company: "Acme",
    projectType: "POS",
    budget: "5k-10k",
    message: "I need a POS system",
    visitorId: "v-1",
  });

  assert.equal(res.status, 201);
  assert.equal(res.body.success, true);
  const lead = store.leads[0];
  assert.equal(lead.name, "Test Visitor", "trimmed");
  assert.equal(lead.email, "visitor@example.com", "trimmed");
  assert.equal(lead.phone, "+201012345678", "normalised to E.164");
  assert.equal(lead.status, "new");
  assert.equal(store.contacts.length, 1);
  assert.equal(lead.contactId, store.contacts[0].id);
  assert.deepEqual(store.linkedVisitors, [{ visitorIds: ["v-1"], contactId: store.contacts[0].id }]);
  assert.equal(store.notifications[0].type, "lead");
});

test("POST /leads: the Campaign form's minimal payload is accepted", async (t) => {
  const store = installFakeRepos(t);
  const api = await serveRouter(t, "/leads", publicLeadsRouter);
  const res = await api.post("/leads", { source: "campaign", name: "Sara", email: "s@example.com", message: "3 branches" });
  assert.equal(res.status, 201);
  assert.equal(store.leads[0].source, "campaign");
  assert.match(String(store.notifications[0].title), /^New campaign lead: Sara$/);
});

test("POST /leads: a bad source is a 400 in the standard envelope and nothing is stored", async (t) => {
  const store = installFakeRepos(t);
  const api = await serveRouter(t, "/leads", publicLeadsRouter);
  const res = await api.post("/leads", { source: "chat", name: "A", email: "a@b.co", message: "m" });
  assert.equal(res.status, 400);
  assert.deepEqual(res.body.errors, [{ code: "BAD_REQUEST", message: 'source must be "contact", "campaign" or "callback"' }]);
  assert.equal(store.leads.length, 0);
});

test("POST /leads: the service's required-field messages still reach the form", async (t) => {
  installFakeRepos(t);
  const api = await serveRouter(t, "/leads", publicLeadsRouter);
  const cases: [Record<string, unknown>, string][] = [
    [{ source: "contact", email: "a@b.co", message: "m" }, "Name is required"],
    [{ source: "contact", name: "A", message: "m" }, "Enter an email address or a phone number"],
    // A number that cannot be dialled does not stand in for the email.
    [{ source: "contact", name: "A", phone: "123", message: "m" }, "Enter an email address or a phone number"],
    [{ source: "contact", name: "A", email: "a@b.co", message: "   " }, "Message is required"],
  ];
  for (const [body, message] of cases) {
    const res = await api.post("/leads", body);
    assert.equal(res.status, 400);
    assert.equal(res.body.errors[0].message, message);
  }
});

test("POST /leads: the Contact form is accepted with a phone number and no email", async (t) => {
  const store = installFakeRepos(t);
  const api = await serveRouter(t, "/leads", publicLeadsRouter);
  const res = await api.post("/leads", { source: "contact", name: "Mona", phone: "+20 101 234 5678", message: "A shop site" });
  assert.equal(res.status, 201);
  assert.equal(store.leads[0].email, undefined);
  assert.equal(store.leads[0].phone, "+201012345678");
});

test("POST /leads: a call-back request needs only a number, read in the visitor's country", async (t) => {
  const store = installFakeRepos(t);
  const api = await serveRouter(t, "/leads", publicLeadsRouter);
  const res = await api.post("/leads", {
    source: "callback",
    phone: "٠١٠١٢٣٤٥٦٧٨",
    timezone: "Africa/Cairo",
    page: "/ar/services/web-development?utm_term=x",
    lang: "ar",
    topic: "تصميم المواقع",
    visitorId: "v-callback",
  });
  assert.equal(res.status, 201);
  const lead = store.leads[0];
  assert.equal(lead.source, "callback");
  assert.equal(lead.phone, "+201012345678", "Arabic digits, national format, Egypt from the time zone");
  assert.equal(lead.name, "+20 10 12345678", "no name typed: the number stands in for it");
  assert.equal(lead.email, undefined);
  assert.equal(lead.page, "/ar/services/web-development", "query string dropped");
  assert.equal(lead.lang, "ar");
  assert.equal(lead.message, "Call-back request: تصميم المواقع\nPage /ar/services/web-development · Language ar");
  assert.equal(store.contacts.length, 1);
  assert.deepEqual(store.contacts[0].sources, ["contact"], "filed with the other site forms");
  assert.match(String(store.notifications[0].title), /^Call me back: \+20 10 12345678$/);
});

test("POST /leads: a call-back request keeps a typed name, and refuses a number that cannot be dialled", async (t) => {
  const store = installFakeRepos(t);
  const api = await serveRouter(t, "/leads", publicLeadsRouter);
  const ok = await api.post("/leads", { source: "callback", name: "  Youssef ", phone: "+966 50 123 4567" });
  assert.equal(ok.status, 201);
  assert.equal(store.leads[0].name, "Youssef");
  assert.equal(store.leads[0].phone, "+966501234567");
  assert.equal(store.leads[0].message, "Call-back request");

  for (const phone of [undefined, "", "12345", "not a number"]) {
    const bad = await api.post("/leads", { source: "callback", name: "A", phone });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.errors[0].code, "INVALID_PHONE");
  }
  assert.equal(store.leads.length, 1);
});

test("POST /leads: a CRM failure never costs the visitor their lead", async (t) => {
  quiet(t);
  const store = installFakeRepos(t, { failCrm: true });
  const api = await serveRouter(t, "/leads", publicLeadsRouter);
  const res = await api.post("/leads", { source: "contact", name: "A", email: "a@b.co", message: "m" });
  assert.equal(res.status, 201);
  assert.equal(store.leads.length, 1);
  assert.equal(store.contacts.length, 0);
  assert.equal(store.notifications[0].link, "/inbox", "no contact, so the alert links to the inbox");
});

test("POST /newsletter: a new address is 201, the same address again is 200 and not a duplicate", async (t) => {
  const store = installFakeRepos(t);
  const api = await serveRouter(t, "/newsletter", publicNewsletterRouter);

  const first = await api.post("/newsletter", { email: "News.Reader@Example.com", source: "footer", lang: "ar", visitorId: "v1" });
  assert.equal(first.status, 201);
  assert.deepEqual(first.body.data, { id: store.subscribers[0].id, created: true });
  assert.equal(store.subscribers[0].email, "news.reader@example.com", "lower-cased");

  const again = await api.post("/newsletter", { email: "news.reader@example.com", source: "article" });
  assert.equal(again.status, 200);
  assert.equal((again.body.data as { created: boolean }).created, false);
  assert.equal(store.subscribers.length, 1);
  assert.equal(store.notifications.filter((n) => n.type === "newsletter").length, 1, "one alert, for the first sign-up only");
});

test("POST /newsletter: the honeypot answers 201 and stores nothing", async (t) => {
  const store = installFakeRepos(t);
  const api = await serveRouter(t, "/newsletter", publicNewsletterRouter);
  const res = await api.post("/newsletter", { email: "bot@example.com", website: "http://spam.example" });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body.data, { created: true });
  assert.equal(store.subscribers.length, 0);
  assert.equal(store.notifications.length, 0);
});

test("POST /newsletter: an invalid address is a 400 with the form's message", async (t) => {
  installFakeRepos(t);
  const api = await serveRouter(t, "/newsletter", publicNewsletterRouter);
  for (const email of ["not-an-email", "", 42, undefined]) {
    const res = await api.post("/newsletter", { email });
    assert.equal(res.status, 400, String(email));
    assert.equal(res.body.errors[0].message, "Enter a valid email address.");
  }
});

test("POST /newsletter: an unknown source falls back to footer", async (t) => {
  const store = installFakeRepos(t);
  const api = await serveRouter(t, "/newsletter", publicNewsletterRouter);
  await api.post("/newsletter", { email: "a@example.com", source: "somewhere-else" });
  assert.equal(store.subscribers[0].source, "footer");
});

// --- What a stranger can make the lead endpoint do ---

test("POST /leads: the answer says it arrived and nothing about the CRM", async (t) => {
  const store = installFakeRepos(t);
  const api = await serveRouter(t, "/leads", publicLeadsRouter);
  const res = await api.post("/leads", { source: "contact", name: "A", email: "a@example.com", phone: "+201012345678", message: "hello" });
  assert.equal(res.status, 201);
  assert.deepEqual(res.body.data, { id: store.leads[0].id, status: "new" });
  assert.equal(JSON.stringify(res.body).includes(String(store.contacts[0].id)), false, "no contact id: it would reveal who is already a customer");
});

test("POST /leads: the honeypot answers 201 and stores no lead; the bell keeps one line, a few an hour at most", async (t) => {
  const store = installFakeRepos(t);
  _resetSpamTrap();
  const api = await serveRouter(t, "/leads", publicLeadsRouter);
  const bot = { source: "contact", name: "Bot", email: "bot@example.com", message: "buy pills", website: "https://spam.example" };
  const res = await api.post("/leads", bot);
  assert.equal(res.status, 201);
  assert.deepEqual(res.body.data, { id: "received", status: "new" });
  assert.equal(store.leads.length, 0);
  assert.equal(store.contacts.length, 0);
  // Not a lead alert, and nothing a wave of bots can fill the bell with.
  assert.deepEqual(store.notifications.map((n) => [n.type, n.title]), [["security", "Blocked as spam: contact form"]]);
  assert.match(String(store.notifications[0].body), /^Bot — bot@example\.com\n/);
  for (let i = 0; i < 20; i++) await api.post("/leads", bot);
  assert.equal(store.notifications.length, 6);
  assert.equal(store.leads.length, 0);
  store.notifications.length = 0;
  // A real browser sends the field empty, and that is a normal lead.
  const real = await api.post("/leads", { source: "contact", name: "Real", email: "real@example.com", message: "hi", website: "" });
  assert.equal(real.status, 201);
  assert.equal(store.leads.length, 1);
});

test("POST /leads: oversized and malformed fields are refused or cut, never stored whole", async (t) => {
  const store = installFakeRepos(t);
  const api = await serveRouter(t, "/leads", publicLeadsRouter);
  const base = { source: "contact", name: "A", email: "a@example.com", message: "m" };

  const longMessage = await api.post("/leads", { ...base, message: "x".repeat(5001) });
  assert.equal(longMessage.status, 400);
  assert.match(longMessage.body.errors[0].message, /too long/);

  for (const email of ["not-an-email", "a@b", `${"a".repeat(200)}@example.com`, "a@example.com?bcc=x%40evil.example", "a@example.com#x"]) {
    const res = await api.post("/leads", { ...base, email });
    assert.equal(res.status, 400, email);
    assert.equal(res.body.errors[0].message, "Please check the email address.");
  }
  assert.equal(store.leads.length, 0);

  const ok = await api.post("/leads", {
    ...base,
    message: "x".repeat(5000),
    company: "c".repeat(1000),
    projectType: "p".repeat(1000),
    budget: "b".repeat(1000),
    phone: "9".repeat(500),
  });
  assert.equal(ok.status, 201);
  const lead = store.leads[0];
  assert.equal(String(lead.company).length, 160);
  assert.equal(String(lead.projectType).length, 80);
  assert.equal(String(lead.budget).length, 80);
  assert.ok(String(lead.phone).length <= 40);
});

test("POST /leads: objects where text belongs are a 400, not a database query", async (t) => {
  const store = installFakeRepos(t);
  const api = await serveRouter(t, "/leads", publicLeadsRouter);
  for (const body of [
    { source: "contact", name: { $ne: "" }, email: "a@example.com", message: "m" },
    { source: "contact", name: "A", email: { $gt: "" }, message: "m" },
    { source: "contact", name: "A", email: "a@example.com", message: ["m"] },
    { source: { $ne: "x" }, name: "A", email: "a@example.com", message: "m" },
  ]) {
    assert.equal((await api.post("/leads", body)).status, 400);
  }
  assert.equal(store.leads.length, 0);
});
