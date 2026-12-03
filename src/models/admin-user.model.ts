import { Schema, model } from "mongoose";
import type { AdminUser } from "../shared/types/index.js";

const adminUserSchema = new Schema<AdminUser>({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  name: String,
  role: { type: String, enum: ["admin"], default: "admin" },
  createdAt: { type: String, required: true },
  tokenVersion: { type: Number, default: 0 },
  passwordChangedAt: String,
  totpEnabled: { type: Boolean, default: false },
  // `select: false`: these leave the database only through
  // `AdminUserRepository.getWithSecrets`, never through a list or a plain get.
  totpSecret: { type: String, select: false },
  totpPendingSecret: { type: String, select: false },
  totpLastStep: Number,
  recoveryCodes: { type: [String], select: false, default: undefined },
});

export const AdminUserModel = model<AdminUser>("AdminUser", adminUserSchema, "adminUsers");
