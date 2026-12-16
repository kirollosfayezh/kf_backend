import { test } from "node:test";
import assert from "node:assert/strict";
import { leadTelegram, whatsAppLink, whatsAppOpener } from "./lead-alert.js";
import type { Lead } from "../types/index.js";

const base = { status: "new", createdAt: "2026-12-15T09:30:00.000Z", updatedAt: "2026-12-15T09:30:00.000Z" } as const;

test("contact-form lead with only an email: full details, no WhatsApp button", () => {
  const lead: Lead = {
    ...base, source: "contact", name: "nour adel", email: "nour.adel@example.com", company: "Glow Co",
    projectType: "Custom software", budget: "Under $2k", message: "Website, dashboard, mobile app, online payment and refunds",
  };
  const t = leadTelegram(lead, "c1");
  assert.match(t.html, /<b>Email:<\/b> nour\.adel@example\.com/);
  assert.match(t.html, /<b>Company:<\/b> Glow Co/);
  assert.match(t.html, /<b>Budget:<\/b> Under \$2k/);
  assert.match(t.html, /online payment and refunds/);
  assert.equal(whatsAppLink(lead), undefined);
  assert.ok(!t.buttons.flat().some((b) => b.url.includes("wa.me")));
  assert.ok(t.buttons.flat().some((b) => b.url.startsWith("https://mail.google.com/mail/?view=cm") && b.url.includes("nour.adel%40example.com")));
  if (process.env.SHOW) console.log("\n" + t.html + "\n", JSON.stringify(t.buttons));
});

test("Arabic call-back: WhatsApp button with an Egyptian Arabic opener", () => {
  const lead: Lead = { ...base, source: "callback", name: "Omar Hassan", phone: "+201000000000", page: "/ar/contact", lang: "ar", message: "Call-back request" };
  const t = leadTelegram(lead, "c2");
  const wa = t.buttons.flat().find((b) => b.url.startsWith("https://wa.me/201000000000?text="));
  assert.ok(wa, "WhatsApp button");
  assert.match(whatsAppOpener(lead), /^أهلاً Omar، معاك كيرلس/);
  assert.match(t.html, /<b>Phone:<\/b> \+201000000000/);
  if (process.env.SHOW) console.log("\n" + t.html + "\n", JSON.stringify(t.buttons.map((r) => r.map((b) => b.text))), "\n" + whatsAppOpener(lead));
});

test("English lead with a phone: opener names the request", () => {
  const lead: Lead = { ...base, source: "contact", name: "john", phone: "+966501234567", projectType: "Mobile Applications", message: "hi <b>x</b>" };
  assert.match(whatsAppOpener(lead), /^Hi John, this is Kirollos from KF Tech Solutions 👋\nI got your request for mobile applications\./);
  assert.match(leadTelegram(lead).html, /hi &lt;b&gt;x&lt;\/b&gt;/);
});
