import { repos } from "../../repositories/index.js";
import { emitToAdmins } from "../../realtime/io.js";
import type { AdminNotification } from "../types/index.js";

/**
 * What happens to a form entry the hidden "website" field caught.
 *
 * It is not stored as a lead and nobody is paged — that is the point of the
 * trap. But it is not thrown away unseen either: a browser's autofill can,
 * rarely, write into a field the person never saw, and that person was told
 * their message arrived. So the dashboard's bell gets one line saying who it
 * was, and a real person caught by mistake can still be called back.
 *
 * Never Telegram (a wave of bots would bury the real alerts), and only a
 * handful an hour: the bell is not a place a script gets to fill either.
 */
const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 6;
let windowStart = 0;
let noted = 0;

/** Test seam. */
export function _resetSpamTrap(): void {
  windowStart = 0;
  noted = 0;
}

const short = (value: unknown, max = 80): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

export async function noteBlockedEntry(form: "contact form" | "call booking", who: { name?: unknown; phone?: unknown; email?: unknown }): Promise<void> {
  const now = Date.now();
  if (now - windowStart >= WINDOW_MS) {
    windowStart = now;
    noted = 0;
  }
  if (noted >= MAX_PER_WINDOW) return;
  noted += 1;

  const contact = [short(who.phone, 40), short(who.email, 120)].filter(Boolean).join(" · ");
  try {
    const alert: AdminNotification = {
      type: "security",
      title: `Blocked as spam: ${form}`,
      body:
        `${short(who.name) || "No name"}${contact ? ` — ${contact}` : ""}\n` +
        "The hidden anti-spam field was filled in, which is almost always a bot. If this looks like a real person, contact them.",
      createdAt: new Date().toISOString(),
    };
    emitToAdmins("admin:notification", await repos.notifications.create(alert));
  } catch (err) {
    console.error("spam-trap note failed:", err instanceof Error ? err.message : err);
  }
}
