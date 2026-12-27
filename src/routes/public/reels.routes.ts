import { Router } from "express";
import { asyncHandler } from "../../shared/http/async-handler.js";
import { ok } from "../../shared/http/api-response.js";
import { parseBody } from "../../shared/http/validate.js";
import { getReelLikeCounts, setReelLike } from "../../shared/services/reel-likes.service.js";
import { reelLikeBodySchema } from "./schemas.js";

/**
 * Likes on the site's reels (the reels themselves are static files on the
 * site; only the likes live here). Both routes are rate-limited per address
 * in app.ts.
 */
export const publicReelsRouter = Router();

// Every reel's count in one answer, so a visitor browsing twenty reels asks
// once. Browsers may reuse it for half a minute.
publicReelsRouter.get(
  "/likes",
  asyncHandler(async (_req, res) => {
    res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=120");
    ok(res, { counts: await getReelLikeCounts() });
  })
);

publicReelsRouter.post(
  "/likes",
  asyncHandler(async (req, res) => {
    ok(res, await setReelLike(parseBody(reelLikeBodySchema, req.body)));
  })
);
