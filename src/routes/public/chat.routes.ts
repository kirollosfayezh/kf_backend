import { Router } from "express";
import { asyncHandler } from "../../shared/http/async-handler.js";
import { ok } from "../../shared/http/api-response.js";
import { paramStr } from "../../shared/http/params.js";
import type { Request } from "express";
import {
  assertVisitorId,
  getThread,
  listMessages,
  openThread,
  sendMessage,
  setTyping,
  startSession,
} from "../../shared/services/chat.service.js";

/** The thread a request is about — refused unless it has the shape of a browser-made id. */
const threadId = (req: Request) => assertVisitorId(paramStr(req.params.visitorId));

/**
 * Visitor-side chat. A visitor is identified only by the random `visitorId` their
 * browser generates and keeps in localStorage — there is no visitor login. That
 * id is the one key to a thread: nothing here returns a thread or its messages
 * for anything guessable, such as a phone number.
 *
 * The whole router is mounted behind `PUBLIC_CHAT_ENABLED` (see app.ts) and
 * answers 404 while the site's widget is switched off.
 */
export const publicChatRouter = Router();

/**
 * The widget's phone step: validates the number for its country, then starts a
 * thread or resumes the latest one for that number. See `startSession`.
 */
publicChatRouter.post(
  "/session",
  asyncHandler(async (req, res) => {
    const { visitorId, phone, country, name } = req.body ?? {};
    ok(res, await startSession({ visitorId, phone, country, name }));
  })
);

/** This browser's thread, or null — lets the widget know whether a phone is on file. */
publicChatRouter.get(
  "/threads/:visitorId",
  asyncHandler(async (req, res) => {
    ok(res, await getThread(threadId(req)));
  })
);

publicChatRouter.post(
  "/threads/:visitorId",
  asyncHandler(async (req, res) => {
    const { name, contact } = req.body ?? {};
    const thread = await openThread(threadId(req), { name, contact });
    ok(res, thread);
  })
);

publicChatRouter.get(
  "/threads/:visitorId/messages",
  asyncHandler(async (req, res) => {
    ok(res, await listMessages(threadId(req)));
  })
);

publicChatRouter.post(
  "/threads/:visitorId/messages",
  asyncHandler(async (req, res) => {
    const message = await sendMessage(threadId(req), "visitor", req.body?.text);
    ok(res, message, 201);
  })
);

publicChatRouter.patch(
  "/threads/:visitorId/typing",
  asyncHandler(async (req, res) => {
    await setTyping(threadId(req), Boolean(req.body?.typing));
    ok(res, { ok: true });
  })
);
