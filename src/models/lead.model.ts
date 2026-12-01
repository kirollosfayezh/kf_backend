import { Schema, model } from "mongoose";
import type { Lead } from "../shared/types/index.js";

const leadSchema = new Schema<Lead>({
  source: { type: String, enum: ["contact", "campaign", "callback"], required: true },
  status: { type: String, enum: ["new", "contacted", "won", "lost"], default: "new" },
  name: { type: String, required: true },
  // Required by the service for the full forms; a call-back request has none.
  email: String,
  phone: String,
  company: String,
  projectType: String,
  budget: String,
  message: { type: String, required: true },
  page: String,
  lang: String,
  /** The browser that sent it, and the CRM contact it was filed under. */
  visitorId: String,
  contactId: { type: String, index: true },
  createdAt: { type: String, required: true },
  updatedAt: { type: String, required: true },
});

export const LeadModel = model<Lead>("Lead", leadSchema);
