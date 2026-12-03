import { Router } from "express";
import { ok } from "../../shared/http/api-response.js";
import { env } from "../../config/env.js";

/**
 * What the server believes about where a request came from.
 *
 * The rate limits and the sign-in alerts are keyed on the client's address,
 * which Express derives from `X-Forwarded-For` and the `trust proxy` hop count.
 * Set one hop too few and every visitor shares a proxy's address; one too many
 * and a caller can forge their own. The only way to know the right number is
 * to look at a real request as it arrives in production — this shows it, to a
 * signed-in admin only (the Security screen prints it).
 */
export const adminDiagnosticsRouter = Router();

const header = (value: string | string[] | undefined) => (Array.isArray(value) ? value.join(", ") : (value ?? null));

adminDiagnosticsRouter.get("/request-ip", (req, res) => {
  ok(res, {
    ip: req.ip ?? null,
    ips: req.ips,
    trustProxyHops: env.trustProxyHops,
    forwardedFor: header(req.headers["x-forwarded-for"]),
    cfConnectingIp: header(req.headers["cf-connecting-ip"]),
    trueClientIp: header(req.headers["true-client-ip"]),
    remoteAddress: req.socket.remoteAddress ?? null,
  });
});
