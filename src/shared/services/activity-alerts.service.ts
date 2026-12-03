import { notify } from "./notify.service.js";
import { channelOf } from "../tracking.js";
import type { TouchInfo, Visitor } from "../types/index.js";

/**
 * Telegram alerts for what people do on the site before they write to us:
 * every new visit (where from, which page) and every tap on WhatsApp, the
 * phone number or the email address.
 *
 * Telegram only (`feed: false`): a visit is not something to file in the
 * dashboard's alert bell, which stays for leads, chats and bookings. Each
 * kind has its own switch on the dashboard's Notifications screen.
 *
 * Bots never get here (the caller skips crawler user agents), and the owner's
 * own devices send no analytics at all (`?kf_owner=on`).
 */

/** A new tab within this long of the last activity is the same visit, not a new one. */
const SAME_VISIT_MS = 30 * 60 * 1000;

/**
 * A ceiling on these alerts as a whole. The beacon that feeds them is public,
 * so a script can invent visitors; and Telegram limits how fast a bot may
 * post, so a flood here would delay or drop the alerts that matter — leads,
 * chats and bookings, which go through `notify` directly and are never held.
 *
 * Past the ceiling one message says alerts are paused; when the window turns
 * over, one message says how many were held. Nothing is lost: every visit is
 * still on the Visitors screen.
 */
export const ACTIVITY_WINDOW_MS = 5 * 60 * 1000;
export const ACTIVITY_MAX_PER_WINDOW = 20;

const gate = { windowStart: 0, sent: 0, held: 0 };

export interface GateDecision {
  /** Send this alert. */
  allow: boolean;
  /** The ceiling was reached by this very alert: say once that alerts are paused. */
  justPaused: boolean;
  /** A new window opened after a pause: this many alerts were held in the last one. */
  heldBefore: number;
}

/** Decides one alert and updates the window. Pure but for the module's counter; exported for the tests. */
export function admitActivityAlert(now: number): GateDecision {
  let heldBefore = 0;
  if (now - gate.windowStart >= ACTIVITY_WINDOW_MS) {
    heldBefore = gate.held;
    gate.windowStart = now;
    gate.sent = 0;
    gate.held = 0;
  }
  if (gate.sent < ACTIVITY_MAX_PER_WINDOW) {
    gate.sent += 1;
    return { allow: true, justPaused: false, heldBefore };
  }
  gate.held += 1;
  return { allow: false, justPaused: gate.held === 1, heldBefore };
}

/** Test seam. */
export function _resetActivityGate(): void {
  gate.windowStart = 0;
  gate.sent = 0;
  gate.held = 0;
}

type ActivityAlert = { type: "visitor" | "contact_tap"; title: string; body: string };

async function sendActivity(alert: ActivityAlert, now = Date.now()): Promise<void> {
  const decision = admitActivityAlert(now);
  if (decision.heldBefore > 0) {
    await notify({
      type: alert.type,
      title: `${decision.heldBefore} more visits and taps while alerts were paused`,
      body: "They are all on the Visitors screen.",
      link: "/visitors",
      feed: false,
    });
  }
  if (decision.allow) {
    await notify({ ...alert, link: "/visitors", feed: false });
  } else if (decision.justPaused) {
    await notify({
      type: alert.type,
      title: "Visit alerts paused for a few minutes",
      body: `More than ${ACTIVITY_MAX_PER_WINDOW} in ${ACTIVITY_WINDOW_MS / 60000} minutes — unusually busy, or a script. Leads, chats and bookings still alert as normal.`,
      link: "/visitors",
      feed: false,
    });
  }
}

const regionNames = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" });
  } catch {
    return null;
  }
})();

/** "🇪🇬 Egypt" from "EG"; empty when unknown. */
export function countryLabel(iso?: string): string {
  if (!iso || !/^[A-Z]{2}$/.test(iso)) return "";
  const flag = String.fromCodePoint(...[...iso].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
  return `${flag} ${regionNames?.of(iso) ?? iso}`;
}

const hostOf = (url?: string) => (url ?? "").replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");

/** One line saying where the visit came from, naming the ad keyword when there is one. */
export function sourceLabel(touch?: TouchInfo): string {
  const channel = channelOf(touch);
  if (channel === "paid") {
    const platform = touch?.fbclid ? "Meta ads" : touch?.gclid || touch?.gbraid || touch?.wbraid ? "Google Ads" : touch?.utmSource || "Paid ad";
    const kw = touch?.utmTerm ? ` — keyword «${touch.utmTerm}»` : "";
    const camp = touch?.utmCampaign ? ` (campaign ${touch.utmCampaign})` : "";
    return `💰 ${platform}${kw}${camp}`;
  }
  if (channel === "campaign") return `📣 Campaign: ${[touch?.utmSource, touch?.utmCampaign].filter(Boolean).join(" / ")}`;
  if (channel === "search") return `🔎 Search: ${hostOf(touch?.referrer)}`;
  if (channel === "social") return `👥 Social: ${hostOf(touch?.referrer)}`;
  if (channel === "referral") return `🔗 Link from ${hostOf(touch?.referrer)}`;
  return "➡️ Direct (typed the address or a saved link)";
}

function who(v: Partial<Visitor> & { touch?: TouchInfo }): string {
  return [countryLabel(v.country), v.device, [v.os, v.browser].filter(Boolean).join(" "), v.lang?.toUpperCase()]
    .filter(Boolean)
    .join(" · ");
}

export interface VisitAlert {
  visitor: Partial<Visitor> & { touch?: TouchInfo };
  /** The profile as it was before this beacon, or null for a first visit. */
  before: Pick<Visitor, "sessions" | "lastSeenAt"> | null;
}

/** True when this session should be announced: a first visit, or a return after a break. */
export function isNewVisit(before: VisitAlert["before"], now: number): boolean {
  if (!before) return true;
  const last = Date.parse(before.lastSeenAt ?? "");
  return !Number.isFinite(last) || now - last > SAME_VISIT_MS;
}

export function alertVisit({ visitor, before }: VisitAlert): Promise<void> {
  const n = (before?.sessions ?? 0) + 1;
  const title = before ? `Returning visitor (visit ${n})` : "New visitor";
  const body = [who(visitor), sourceLabel(visitor.touch), visitor.touch?.landingPath ? `📄 Landed on ${visitor.touch.landingPath}` : ""]
    .filter(Boolean)
    .join("\n");
  return sendActivity({ type: "visitor", title, body });
}

const TAPS: [RegExp, string][] = [
  [/(^|\.)whatsapp$/, "WhatsApp tap"],
  [/(^|\.)phone$/, "Phone call tap"],
  [/(^|\.)email$/, "Email tap"],
];

/** The alert title for a contact control's click label, or null for any other click. */
export function tapTitle(label?: string): string | null {
  if (!label) return null;
  for (const [pattern, title] of TAPS) if (pattern.test(label)) return title;
  return null;
}

export function alertTap(title: string, path: string, label: string, visitor: (Partial<Visitor> & { touch?: TouchInfo }) | null): Promise<void> {
  const body = [`📄 On ${path} (${label})`, visitor ? who(visitor) : "", visitor?.touch ? sourceLabel(visitor.touch) : ""]
    .filter(Boolean)
    .join("\n");
  return sendActivity({ type: "contact_tap", title, body });
}
