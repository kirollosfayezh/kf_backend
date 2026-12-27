import { ReelLikeModel } from "../../models/reel-like.model.js";

/**
 * Likes on the site's reels. Three questions, asked by reel-likes.service.ts:
 * how many each reel has, add one, take one away.
 */
export class ReelLikeRepository {
  /** `{ slug: likes }` for every reel that has at least one. */
  async counts(): Promise<Record<string, number>> {
    const rows = await ReelLikeModel.aggregate<{ _id: string; n: number }>([{ $group: { _id: "$slug", n: { $sum: 1 } } }]).exec();
    return Object.fromEntries(rows.map((r) => [r._id, r.n]));
  }

  /** True when this added a like; false when the device had already liked it. */
  async add(slug: string, device: string, now: string): Promise<boolean> {
    const res = await ReelLikeModel.updateOne({ slug, device }, { $setOnInsert: { slug, device, createdAt: now } }, { upsert: true }).exec();
    return res.upsertedCount > 0;
  }

  /** True when this removed a like; false when there was none to remove. */
  async remove(slug: string, device: string): Promise<boolean> {
    const res = await ReelLikeModel.deleteOne({ slug, device }).exec();
    return res.deletedCount > 0;
  }
}
