import { env } from "../../config/env.js";
import type { Lead } from "../types/index.js";

/**
 * The Telegram alert for a new lead (owner request, 16 Dec 2026): every detail
 * the form collected, on its own line, plus buttons to answer straight from
 * Telegram — WhatsApp opens a chat with the person with a short first message
 * already typed (the owner only presses send), and the dashboard button opens
 * the contact. Telegram makes the phone number and the email in the text
 * tappable by itself (call / mail), so they need no button.
 */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** First name for the greeting; nothing when the "name" is really the number. */
function firstName(lead: Lead): string {
  const name = lead.name?.trim() ?? "";
  if (!name || /^[+\d\s()-]+$/.test(name)) return "";
  const first = name.split(/\s+/)[0];
  return first.charAt(0).toUpperCase() + first.slice(1);
}

/** The first WhatsApp message, in the visitor's language (Arabic page → Egyptian Arabic). */
export function whatsAppOpener(lead: Lead): string {
  const first = firstName(lead);
  const arabic = (lead.lang ?? "").startsWith("ar") || (lead.page ?? "").startsWith("/ar");
  const callback = lead.source === "callback";
  if (arabic) {
    const hi = first ? `أهلاً ${first}` : "أهلاً بحضرتك";
    const what = callback
      ? "حضرتك طلبت إننا نكلمك من موقعنا."
      : `وصلني طلب حضرتك${lead.projectType ? ` (${lead.projectType})` : ""}.`;
    return `${hi}، معاك كيرلس من KF Tech Solutions 👋\n${what}\nممكن نتكلم 10 دقايق أفهم التفاصيل؟ إمتى يكون وقت مناسب لحضرتك؟`;
  }
  const hi = first ? `Hi ${first}` : "Hi";
  const what = callback
    ? "You asked us to call you back from our website."
    : `I got your request${lead.projectType ? ` for ${lead.projectType.toLowerCase()}` : ""}.`;
  return `${hi}, this is Kirollos from KF Tech Solutions 👋\n${what}\nI'd love a quick 10-minute call to understand the details. When are you free?`;
}

/** wa.me link with the opener typed in, or nothing when there is no usable number. */
export function whatsAppLink(lead: Lead): string | undefined {
  const digits = (lead.phone ?? "").replace(/[^\d]/g, "");
  if (digits.length < 8) return undefined;
  return `https://wa.me/${digits}?text=${encodeURIComponent(whatsAppOpener(lead))}`;
}

/**
 * Gmail compose link with the same opener (the owner's mail is Gmail). Bot
 * buttons only accept https links, so a mailto: link cannot be a button.
 */
export function emailLink(lead: Lead): string | undefined {
  if (!lead.email) return undefined;
  const arabic = (lead.lang ?? "").startsWith("ar") || (lead.page ?? "").startsWith("/ar");
  const subject = arabic ? "طلبك من KF Tech Solutions" : "Your request to KF Tech Solutions";
  const q = new URLSearchParams({ view: "cm", fs: "1", to: lead.email, su: subject, body: whatsAppOpener(lead) });
  return `https://mail.google.com/mail/?${q.toString()}`;
}

function cairoTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Cairo", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

const SOURCE: Record<string, string> = {
  contact: "Contact form",
  callback: "Call me back",
  campaign: "Campaign page",
};

export interface TelegramAlert {
  html: string;
  buttons: { text: string; url: string }[][];
}

export function leadTelegram(lead: Lead, contactId?: string): TelegramAlert {
  const callback = lead.source === "callback";
  const row = (label: string, value?: string) => (value ? `<b>${label}:</b> ${esc(value)}` : "");
  const head = `${callback ? "📞" : "📩"} <b>${callback ? "Call me back" : "New lead"}: ${esc(lead.name || lead.phone || "")}</b>`;
  const lines = [
    head,
    "",
    row("Phone", lead.phone),
    row("Email", lead.email),
    row("Company", lead.company),
    row("Wants", lead.projectType),
    row("Budget", lead.budget),
    row("From", [SOURCE[lead.source] ?? lead.source, lead.page, lead.lang && lead.lang.toUpperCase()].filter(Boolean).join(" · ")),
    row("When", cairoTime(lead.createdAt)),
  ].filter((l, i) => l || i === 1);
  if (!callback && lead.message) {
    const msg = lead.message.length > 2500 ? `${lead.message.slice(0, 2500)}…` : lead.message;
    lines.push("", "<b>Message:</b>", esc(msg));
  }
  if (!lead.phone && lead.email) lines.push("", "<i>No phone number given: reply by email.</i>");

  const wa = whatsAppLink(lead);
  const dash = env.dashboardUrl ? `${env.dashboardUrl}${contactId ? `/contacts/${contactId}` : "/inbox"}` : undefined;
  const buttons: TelegramAlert["buttons"] = [];
  if (wa) buttons.push([{ text: "💬 Send WhatsApp message", url: wa }]);
  const mail = emailLink(lead);
  if (mail) buttons.push([{ text: "✉️ Reply by email", url: mail }]);
  if (dash) buttons.push([{ text: "📂 Open in dashboard", url: dash }]);
  return { html: lines.join("\n"), buttons };
}
