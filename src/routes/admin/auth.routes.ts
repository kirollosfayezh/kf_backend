import { Router } from "express";
import { asyncHandler } from "../../shared/http/async-handler.js";
import { ok } from "../../shared/http/api-response.js";
import {
  beginTotpSetup,
  changePassword,
  disableTotp,
  enableTotp,
  getAdminById,
  login,
  loginSecondFactor,
  logoutAll,
  regenerateRecoveryCodes,
} from "../../shared/services/auth.service.js";
import { requestInfo, requireAdmin } from "../../shared/middleware/auth.js";
import type { AuthedRequest } from "../../shared/middleware/auth.js";

/**
 * Sign-in and the account's own security settings. The whole router sits
 * behind the login rate limit (see app.ts): it counts failed requests only, so
 * a wrong password, a wrong code and a wrong "current password" all draw from
 * the same small allowance.
 */
export const adminAuthRouter = Router();

adminAuthRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    const { email, password } = req.body ?? {};
    ok(res, await login(email, password, requestInfo(req)));
  })
);

/** Second step, for an account with two-step sign-in: the challenge from `/login` plus a code. */
adminAuthRouter.post(
  "/login/2fa",
  asyncHandler(async (req, res) => {
    const { challenge, code } = req.body ?? {};
    ok(res, await loginSecondFactor(challenge, code, requestInfo(req)));
  })
);

adminAuthRouter.get(
  "/me",
  requireAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    ok(res, await getAdminById(req.admin!.sub));
  })
);

adminAuthRouter.post(
  "/password",
  requireAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    ok(res, await changePassword(req.admin!.sub, currentPassword, newPassword, requestInfo(req)));
  })
);

adminAuthRouter.post(
  "/logout-all",
  requireAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    ok(res, await logoutAll(req.admin!.sub, requestInfo(req)));
  })
);

adminAuthRouter.post(
  "/2fa/setup",
  requireAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    ok(res, await beginTotpSetup(req.admin!.sub));
  })
);

adminAuthRouter.post(
  "/2fa/enable",
  requireAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    ok(res, await enableTotp(req.admin!.sub, req.body?.code, requestInfo(req)));
  })
);

adminAuthRouter.post(
  "/2fa/disable",
  requireAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    const { password, code } = req.body ?? {};
    ok(res, await disableTotp(req.admin!.sub, password, code, requestInfo(req)));
  })
);

adminAuthRouter.post(
  "/2fa/recovery-codes",
  requireAdmin,
  asyncHandler(async (req: AuthedRequest, res) => {
    ok(res, await regenerateRecoveryCodes(req.admin!.sub, req.body?.password, requestInfo(req)));
  })
);
