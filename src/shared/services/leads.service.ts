import { repos } from "../../repositories/index.js";
import { AppError } from "../errors/app-error.js";
import { normalizePhone } from "../phone.js";
import { countryFromTimezone } from "../tracking.js";
import { addActivity, resolveContact } from "./contacts.service.js";
import { notify } from "./notify.service.js";
import { leadTelegram } from "./lead-alert.js";
import type { ContactSource, Lead, LeadStatus } from "../types/index.js";

export interface CreateLeadInput {
  source: Lead["source"];
  name?: string;
  email?: string;
  phone?: string;
  company?: string;
  projectType?: string;
  budget?: string;
  message?: string;
  /** Call-back form only: the page it was sent from, its language and subject. */
  page?: string;
  lang?: string;
  topic?: string;
  /** The device's IANA time zone, to read a number typed without a country code. */
  timezone?: string;
  visitorId?: string;
}

/** The CRM files a call-back request with the other site forms; the lead itself keeps "callback". */
export function contactSourceOf(source: Lead["source"]): ContactSource {
  return source === "callback" ? "contact" : source;
}

const INVALID_PHONE = "Please enter a valid phone number, including the country code.";

/**
 * Ceilings for a public form. The longest honest message is a few paragraphs;
 * the rest are a line. They keep one request from storing 100 kB and from
 * breaking the Telegram alert, which has a size limit of its own.
 */
const MESSAGE_MAX = 5000;
const EMAIL_MAX = 200;
const PHONE_MAX = 40;
/** The same test the site's form applies before it sends. */
const EMAIL = /^[^\s@?#]+@[^\s@?#]+\.[^\s@?#]+$/;

/** A site path as the form reports it: starts with "/", no query, capped. */
function cleanPage(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim().split(/[?#]/)[0];
  return v.startsWith("/") ? v.slice(0, 200) : undefined;
}

function short(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.replace(/\s+/g, " ").trim();
  return v ? v.slice(0, max) : undefined;
}

export async function createLead(input: CreateLeadInput) {
  // The short "call me back" form asks for a number and nothing else, so the
  // number is the one thing it must have — and it must be one we can dial.
  const callback = input.source === "callback";
  const rawPhone = input.phone?.trim().slice(0, PHONE_MAX);
  const email = input.email?.trim() || undefined;
  if (email && (email.length > EMAIL_MAX || !EMAIL.test(email))) {
    throw AppError.badRequest("Please check the email address.");
  }
  if ((input.message?.trim().length ?? 0) > MESSAGE_MAX) {
    throw AppError.badRequest("That message is too long. Please shorten it, or send the details by email.");
  }
  const normalized = rawPhone ? normalizePhone(rawPhone, countryFromTimezone(input.timezone)) : null;

  if (callback) {
    if (!normalized) throw new AppError(400, "INVALID_PHONE", INVALID_PHONE);
  } else {
    if (!input.name?.trim()) throw AppError.badRequest("Name is required");
    // One way to answer is enough: an email, or a number we can dial. Most
    // visitors here live on WhatsApp and many have no work email to give.
    if (!email && !normalized) throw AppError.badRequest("Enter an email address or a phone number");
    if (!input.message?.trim()) throw AppError.badRequest("Message is required");
  }

  const now = new Date().toISOString();
  // Stored in E.164 when it validates, so it matches the chat's numbers; kept
  // as typed otherwise rather than losing what the person wrote.
  const phone = rawPhone ? (normalized?.e164 ?? rawPhone) : undefined;
  const visitorId = typeof input.visitorId === "string" ? input.visitorId.trim().slice(0, 100) || undefined : undefined;
  const page = cleanPage(input.page);
  const lang = short(input.lang, 8);
  const topic = short(input.topic, 120);
  // A call-back request carries no message of its own: say what it is and
  // where it came from, so the inbox card reads on its own.
  const message = callback
    ? ["Call-back request" + (topic ? `: ${topic}` : ""), [page && `Page ${page}`, lang && `Language ${lang}`].filter(Boolean).join(" · ")]
        .filter(Boolean)
        .join("\n")
    : input.message!.trim();
  const lead: Lead = {
    source: input.source,
    status: "new",
    // Many people leave only the number; it then stands in for the name.
    name: input.name?.trim().slice(0, 120) || normalized?.international || "",
    email,
    phone,
    visitorId,
    company: short(input.company, 160),
    projectType: short(input.projectType, 80),
    budget: short(input.budget, 80),
    message,
    page,
    lang,
    createdAt: now,
    updatedAt: now,
  };
  const saved = await repos.leads.create(lead);
  let contactId: string | undefined;

  // Filing into the CRM must never cost the visitor their submission.
  try {
    const resolved = await resolveContact({
      phone,
      email: lead.email,
      name: lead.name,
      company: lead.company,
      visitorId,
      source: contactSourceOf(lead.source),
    });
    if (resolved) {
      contactId = resolved.contact.id;
      await repos.leads.update(saved.id, { contactId: resolved.contact.id });
      await addActivity(resolved.contact.id, "lead", lead.message, {
        leadId: saved.id,
        source: lead.source,
        projectType: lead.projectType,
        budget: lead.budget,
        page,
      });
    }
  } catch (err) {
    console.error("CRM: could not file lead", err);
  }

  await notify({
    type: "lead",
    title: callback
      ? `Call me back: ${lead.name}`
      : `New ${lead.source === "campaign" ? "campaign" : "contact form"} lead: ${lead.name}`,
    body: [lead.projectType, lead.budget, lead.email, lead.phone].filter(Boolean).join(" · ") + `\n${lead.message}`,
    link: contactId ? `/contacts/${contactId}` : "/inbox",
    contactId,
    telegram: leadTelegram({ ...lead, ...(contactId ? { contactId } : {}) }, contactId),
  });
  return contactId ? { ...saved, contactId } : saved;
}

export function listLeads(status?: LeadStatus) {
  return repos.leads.list({
    where: status ? { status } : undefined,
    orderBy: { field: "createdAt", direction: "desc" },
  });
}

export async function updateLeadStatus(id: string, status: LeadStatus) {
  const existing = await repos.leads.get(id);
  if (!existing) throw AppError.notFound("Lead not found");
  return repos.leads.update(id, { status, updatedAt: new Date().toISOString() });
}
