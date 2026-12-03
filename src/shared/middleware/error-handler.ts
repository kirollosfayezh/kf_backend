import type { NextFunction, Request, Response } from "express";
import { MulterError } from "multer";
import { AppError } from "../errors/app-error.js";
import { fail } from "../http/api-response.js";

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    fail(res, err.statusCode, err.code, err.message);
    return;
  }

  /**
   * Multer rejects an oversized upload by throwing its own error type, which is
   * not an `AppError` — so it used to fall through to a generic 500 "Something
   * went wrong" and the dashboard could not tell the user their file was simply
   * too big. These are client mistakes, so they answer 4xx with a usable message.
   */
  if (err instanceof MulterError) {
    const tooBig = err.code === "LIMIT_FILE_SIZE";
    fail(
      res,
      tooBig ? 413 : 400,
      tooBig ? "FILE_TOO_LARGE" : "UPLOAD_REJECTED",
      tooBig ? "That file is larger than the 10 MB limit." : `Upload rejected: ${err.message}`
    );
    return;
  }

  /**
   * body-parser's own errors (broken JSON, a body over the size limit) are the
   * client's mistake, not ours: 400 / 413, not 500. They are also logged as one
   * line — the error object carries the raw request body, and a mistyped login
   * request would otherwise put a password in the server log.
   */
  const parse = bodyParserError(err);
  if (parse) {
    console.warn(`Rejected request body: ${parse.type}`);
    if (parse.status === 413) fail(res, 413, "BODY_TOO_LARGE", "That request is too large.");
    else fail(res, 400, "BAD_REQUEST", "The request could not be read.");
    return;
  }

  console.error(err);
  fail(res, 500, "INTERNAL_ERROR", "Something went wrong");
}

/** body-parser marks its errors with a `type` such as `entity.parse.failed`. */
function bodyParserError(err: unknown): { type: string; status: number } | null {
  if (!err || typeof err !== "object") return null;
  const { type, status, statusCode } = err as { type?: unknown; status?: unknown; statusCode?: unknown };
  if (typeof type !== "string" || !/^(entity|encoding|charset|request|parameters)\./.test(type)) return null;
  const code = typeof status === "number" ? status : typeof statusCode === "number" ? statusCode : 400;
  return { type, status: code === 413 ? 413 : 400 };
}

export function notFoundHandler(_req: Request, res: Response): void {
  fail(res, 404, "NOT_FOUND", "Route not found");
}
