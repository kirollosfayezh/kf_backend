import { Router } from "express";
import { asyncHandler } from "../../shared/http/async-handler.js";
import { ok } from "../../shared/http/api-response.js";
import { parseBody } from "../../shared/http/validate.js";
import { createLead, type CreateLeadInput } from "../../shared/services/leads.service.js";
import { isHoneypotFilled, leadBodySchema } from "./schemas.js";
import { noteBlockedEntry } from "../../shared/services/spam-trap.service.js";

export const publicLeadsRouter = Router();

publicLeadsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const { website, ...body } = parseBody(leadBodySchema, req.body);
    // Honeypot: a bot gets the success it expects and no lead is stored or
    // sent to Telegram — an error would only teach it which field to leave
    // blank. The bell keeps one line about it (see spam-trap.service).
    if (isHoneypotFilled(website)) {
      await noteBlockedEntry("contact form", body);
      ok(res, { id: "received", status: "new" }, 201);
      return;
    }
    // The schema guarantees the types; `createLead` owns the required-field
    // checks ("Name is required", …) and their messages.
    const lead = await createLead(body as CreateLeadInput);
    // The form needs to know it arrived, nothing more. The stored lead — and
    // the CRM contact it was filed under — stay on the dashboard's side.
    ok(res, { id: lead.id, status: lead.status }, 201);
  })
);
