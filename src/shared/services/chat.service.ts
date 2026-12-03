import { repos } from "../../repositories/index.js";
import { emitToAdmins, emitToThread } from "../../realtime/io.js";
import { randomUUID } from "node:crypto";
import { AppError } from "../errors/app-error.js";
import { normalizePhone } from "../phone.js";
import { isVisitorId } from "../visitor-id.js";
import { addActivity, resolveContact } from "./contacts.service.js";
import { notify } from "./notify.service.js";
import type { ChatSender } from "../types/index.js";

/** A browser-made id (see `isVisitorId`); anything else is refused. */
export function assertVisitorId(visitorId: unknown): string {
  if (!isVisitorId(visitorId)) throw AppError.badRequest("A visitor id is required.");
  return visitorId;
}

const VISITOR_TEXT_MAX = 2000;
const AGENT_TEXT_MAX = 5000;
const short = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

export function listThreads() {
  return repos.chat.listThreads();
}

export function listMessages(visitorId: string) {
  return repos.chat.listMessages(visitorId);
}

export function openThread(visitorId: string, meta?: { name?: unknown; contact?: unknown }) {
  const id = assertVisitorId(visitorId);
  const name = short(meta?.name, 80);
  const contact = short(meta?.contact, 120);
  if (name || contact) {
    return repos.chat.setVisitorMeta(id, { ...(name ? { name } : {}), ...(contact ? { contact } : {}) });
  }
  return repos.chat.getOrCreateThread(id);
}

export function getThread(visitorId: string) {
  return repos.chat.getThread(assertVisitorId(visitorId));
}

/**
 * Starts a chat from the widget's phone step, or continues this browser's own.
 *
 * The phone is validated for its country and stored in E.164. It says who to
 * call back; it is **not** a key to a conversation. A phone number is not a
 * secret — friends, colleagues and anyone holding a business card know it — so
 * typing one never moves a browser into another browser's thread or returns
 * its messages. The browser's own random `visitorId` is the only thing that
 * opens a thread. A returning customer on a new device simply starts a new
 * thread; the CRM files both under the same contact (matched by phone), so
 * the team still sees one person with their whole history.
 *
 * One edge case: this browser's thread already belongs to a *different* phone
 * (a shared computer). That thread is left alone and the new number gets a
 * thread of its own.
 */
export async function startSession(input: {
  visitorId: unknown;
  phone: unknown;
  country?: unknown;
  name?: unknown;
}) {
  const visitorId = assertVisitorId(input.visitorId);
  const phone = normalizePhone(input.phone, input.country);
  if (!phone) {
    throw new AppError(400, "INVALID_PHONE", "Please enter a valid phone number, including the country code.");
  }
  const name = typeof input.name === "string" ? input.name.trim().slice(0, 80) : "";

  const [current, existing] = await Promise.all([
    repos.chat.getThread(visitorId),
    repos.chat.findLatestByPhone(phone.e164),
  ]);

  const sharedBrowser = !!current?.phone && current.phone !== phone.e164;
  const targetId = sharedBrowser ? randomUUID() : visitorId;
  /** True only when this browser's own thread already had this number. */
  const resumed = !!current?.phone && current.phone === phone.e164;

  const thread = await repos.chat.setPhone(targetId, phone.e164, phone.country, name || undefined);
  const messages = await repos.chat.listMessages(targetId);

  emitToAdmins("chat:thread-updated", { thread });

  // File the person in the CRM under their phone, with both ids: the thread's,
  // and this browser's (they differ on a shared computer).
  try {
    const resolved = await resolveContact({
      phone: phone.e164,
      name: name || undefined,
      visitorId: thread.visitorId,
      extraVisitorIds: [visitorId],
      source: "chat",
    });
    if (resolved) {
      await addActivity(
        resolved.contact.id,
        existing ? "chat_resumed" : "chat_started",
        existing ? "Came back to the live chat" : "Started a live chat",
        { visitorId: thread.visitorId }
      );
    }
  } catch (err) {
    console.error("CRM: could not file chat", err);
  }

  return {
    thread,
    messages,
    /** True when this browser already had a conversation under this number. */
    resumed,
    phone: { e164: phone.e164, country: phone.country, international: phone.international },
  };
}

export async function sendMessage(visitorId: string, from: ChatSender, text: unknown) {
  if (typeof text !== "string" || !text.trim()) throw AppError.badRequest("Message text is required");
  if (text.trim().length > (from === "visitor" ? VISITOR_TEXT_MAX : AGENT_TEXT_MAX)) {
    throw AppError.badRequest("That message is too long. Please send it in shorter parts.");
  }

  // A visitor must have given a valid phone first — it is how the team follows
  // up, and how the visitor gets this conversation back later.
  let quietSince: string | undefined;
  if (from === "visitor") {
    const thread = await repos.chat.getThread(visitorId);
    if (!thread?.phone) {
      throw new AppError(400, "PHONE_REQUIRED", "Please add your phone number to start the chat.");
    }
    quietSince = thread.lastMessageAt;
  }

  const message = await repos.chat.addMessage(visitorId, from, text.trim());
  const thread = await repos.chat.getOrCreateThread(visitorId);

  emitToThread(visitorId, "chat:message", message);
  emitToAdmins("chat:thread-updated", { thread, message });

  // One alert per conversation burst, not per message: the first message, or
  // the first after 30 quiet minutes.
  if (from === "visitor") {
    const prior = (await repos.chat.listMessages(visitorId)).length - 1;
    const quiet = !quietSince || Date.now() - Date.parse(quietSince) > 30 * 60 * 1000;
    if (prior === 0 || quiet) {
      const contact = await repos.contacts.findByVisitor(visitorId).catch(() => null);
      void notify({
        type: "chat",
        title: `Live chat: ${thread.visitorMeta?.name || thread.phone || "a visitor"}`,
        body: message.text,
        link: contact ? `/contacts/${contact.id}` : "/chat",
        contactId: contact?.id,
      });
    }
  }

  return message;
}

/** Visitor is typing — only the dashboard needs to know. */
export async function setTyping(visitorId: string, typing: boolean) {
  await repos.chat.setTyping(visitorId, typing);
  emitToAdmins("chat:typing", { visitorId, typing });
}

/** Agent is typing — only that visitor needs to know. */
export function setAgentTyping(visitorId: string, typing: boolean) {
  emitToThread(visitorId, "chat:agent-typing", { visitorId, typing });
}
