/**
 * Idempotent bootstrap for the first dashboard admin user.
 * Usage: npm run seed-admin  (reads MONGODB_URI, SUPERADMIN_EMAIL, SUPERADMIN_PASSWORD)
 */
import mongoose from "mongoose";
import { env, PUBLIC_DEFAULT_PASSWORD } from "../config/env.js";
import { connectDb } from "../db/connect.js";
import { repos } from "../repositories/index.js";
import { hashPassword } from "../shared/services/auth.service.js";

async function main() {
  await connectDb();

  // The fallback password is printed in this public repo, so it may only ever
  // protect a database on this machine. `isProduction` is not the test: this
  // script is usually run from a laptop whose .env points at the real cluster.
  const localDb = /^mongodb:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(env.mongodbUri);
  if (env.superadminPassword === PUBLIC_DEFAULT_PASSWORD && (env.isProduction || !localDb)) {
    throw new Error("Refusing to create an admin with the public default password. Set SUPERADMIN_PASSWORD (12+ characters) first.");
  }

  const email = env.superadminEmail.trim().toLowerCase();
  const [existing] = await repos.adminUsers.list({ where: { email } });

  if (existing) {
    console.log(`Admin user already exists: ${email}`);
  } else {
    await repos.adminUsers.create({
      email,
      passwordHash: await hashPassword(env.superadminPassword),
      role: "admin",
      createdAt: new Date().toISOString(),
    });
    console.log(`Created admin user: ${email}`);
  }

  console.log("Seed completed. Sign in, then switch on two-step sign-in on the dashboard's Security screen.");
  await mongoose.disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
