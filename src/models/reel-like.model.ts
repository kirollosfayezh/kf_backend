import { Schema, model } from "mongoose";

/**
 * One like: a device and the reel it liked. There are no accounts, so the
 * "who" is a random id the visitor's browser made up, stored here hashed.
 * The count a reel shows is the number of rows it has.
 */
export interface ReelLike {
  slug: string;
  /** SHA-256 of the browser's random id. Never an address, never a person. */
  device: string;
  createdAt: string;
}

const reelLikeSchema = new Schema<ReelLike>(
  {
    slug: { type: String, required: true },
    device: { type: String, required: true },
    createdAt: { type: String, required: true },
  },
  { versionKey: false }
);

// One like per device per reel: liking twice is a no-op, not a second row.
reelLikeSchema.index({ slug: 1, device: 1 }, { unique: true });

export const ReelLikeModel = model<ReelLike>("ReelLike", reelLikeSchema, "reelLikes");
