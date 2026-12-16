import { AdminUserModel } from "../../models/admin-user.model.js";
import { MongoRepository } from "./mongo-repo.js";
import type { AdminUser } from "../../shared/types/index.js";
import type { WithId } from "../types.js";

type Doc = { _id: unknown; toObject: (options?: { versionKey?: boolean }) => Record<string, unknown> };

function plain(doc: Doc): WithId<AdminUser> {
  const { _id, ...rest } = doc.toObject({ versionKey: false });
  return { id: String(_id), ...(rest as AdminUser) };
}

/**
 * Dashboard accounts. The generic reads never return the two-step secrets
 * (`select: false` on the schema); the sign-in code asks for them by name here.
 */
export class AdminUserRepository extends MongoRepository<AdminUser> {
  constructor() {
    super(AdminUserModel);
  }

  async findByEmail(email: string): Promise<WithId<AdminUser> | null> {
    const doc = await AdminUserModel.findOne({ email: String(email).trim().toLowerCase() }).exec();
    return doc ? plain(doc) : null;
  }

  /** The account with its authenticator secrets and recovery-code hashes. */
  async getWithSecrets(id: string): Promise<WithId<AdminUser> | null> {
    const doc = await AdminUserModel.findById(id)
      .select("+totpSecret +totpPendingSecret +recoveryCodes")
      .exec()
      .catch(() => null);
    return doc ? plain(doc) : null;
  }

  /** Sets and removes fields in one write. */
  async patch(id: string, set: Partial<AdminUser>, unset: (keyof AdminUser & string)[] = []): Promise<void> {
    const update: Record<string, unknown> = {};
    if (Object.keys(set).length) update.$set = set;
    if (unset.length) update.$unset = Object.fromEntries(unset.map((k) => [k, ""]));
    if (Object.keys(update).length) await AdminUserModel.updateOne({ _id: id }, update).exec();
  }

  /** Invalidates every token issued so far; returns the new version. */
  async bumpTokenVersion(id: string): Promise<number> {
    const doc = await AdminUserModel.findByIdAndUpdate(id, { $inc: { tokenVersion: 1 } }, { returnDocument: "after" }).exec();
    if (!doc) throw new Error(`Admin user not found: ${id}`);
    return (doc.get("tokenVersion") as number | undefined) ?? 0;
  }

  /**
   * Accepts a time-step only if it is newer than the last accepted one — the
   * check and the write are one atomic update, so two requests racing with the
   * same code cannot both pass.
   */
  async claimTotpStep(id: string, step: number): Promise<boolean> {
    const res = await AdminUserModel.updateOne(
      { _id: id, $or: [{ totpLastStep: { $exists: false } }, { totpLastStep: null }, { totpLastStep: { $lt: step } }] },
      { $set: { totpLastStep: step } }
    ).exec();
    return res.modifiedCount === 1;
  }

  /** Spends one recovery code; false when it was not there (wrong, or already used). */
  async consumeRecoveryCode(id: string, hash: string): Promise<boolean> {
    const res = await AdminUserModel.updateOne({ _id: id, recoveryCodes: hash }, { $pull: { recoveryCodes: hash } }).exec();
    return res.modifiedCount === 1;
  }
}
