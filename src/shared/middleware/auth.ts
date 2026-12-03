import type { NextFunction, Request, Response } from "express";
import { AppError } from "../errors/app-error.js";
import { authenticateAdmin } from "../services/auth.service.js";
import type { AdminTokenPayload, RequestInfo } from "../services/auth.service.js";

export interface AuthedRequest extends Request {
  admin?: AdminTokenPayload;
}

export function bearerToken(header: string | undefined): string | null {
  if (!header?.startsWith("Bearer ")) return null;
  return header.slice(7) || null;
}

/**
 * Verifies the admin JWT issued by `POST /api/admin/auth/login` — its
 * signature and expiry, and that it is still current for an account that still
 * exists (a password change or "sign out all devices" cancels older tokens).
 */
export async function requireAdmin(req: AuthedRequest, _res: Response, next: NextFunction): Promise<void> {
  const token = bearerToken(req.headers.authorization);
  if (!token) throw AppError.unauthorized("Missing bearer token");
  req.admin = await authenticateAdmin(token);
  next();
}

/** Where a request came from, for the security alerts. */
export function requestInfo(req: Request): RequestInfo {
  const ua = req.headers["user-agent"];
  return { ip: req.ip, userAgent: typeof ua === "string" ? ua.slice(0, 300) : undefined };
}
