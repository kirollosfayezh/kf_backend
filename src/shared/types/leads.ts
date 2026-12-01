/**
 * Leads from the site's Contact and Campaign forms, and from the short
 * "call me back" form (`callback`): a phone number, an optional name, and the
 * page the visitor was on. A call-back lead has no email, and its message is
 * written by the server from that context.
 */

export type LeadSource = "contact" | "campaign" | "callback";
export type LeadStatus = "new" | "contacted" | "won" | "lost";

export interface Lead extends Record<string, unknown> {
  source: LeadSource;
  status: LeadStatus;
  name: string;
  /** Absent on a call-back request. */
  email?: string;
  phone?: string;
  company?: string;
  projectType?: string;
  budget?: string;
  message: string;
  /** Where the form was sent from (`/ar/services/web-development`) and in which language. */
  page?: string;
  lang?: string;
  visitorId?: string;
  contactId?: string;
  createdAt: string;
  updatedAt: string;
}
