/**
 * Gets the owner back into the dashboard when the normal ways are gone: a
 * forgotten password, or a lost phone with no recovery codes left.
 *
 * It needs the database URI, which only someone with the server's secrets has —
 * that is the proof of ownership. It prints what it would do and changes
 * nothing unless `--apply` is given.
 *
 *   npm run reset-admin-access -- --email you@example.com                      # dry run
 *   npm run reset-admin-access -- --email you@example.com --disable-2fa --apply
 *   NEW_ADMIN_PASSWORD='…' npm run reset-admin-access -- --email you@example.com --set-password --apply
 *
 * The new password is read from the NEW_ADMIN_PASSWORD environment variable,
 * never from the command line, so it does not end up in shell history.
 * Either change signs every device out.
 */
import mongoose from "mongoose";
import { connectDb } from "../db/connect.js";
import { repos } from "../repositories/index.js";
import { assertNewPassword, hashPassword } from "../shared/services/auth.service.js";

const flag = (name: string) => process.argv.includes(name);
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const email = arg("--email")?.trim().toLowerCase();
  const setPassword = flag("--set-password");
  const disable2fa = flag("--disable-2fa");
  const apply = flag("--apply");
  if (!email) throw new Error("Pass --email <the admin's email>.");

  await connectDb();
  const user = await repos.adminUsers.findByEmail(email);
  if (!user) throw new Error(`No admin account with the email ${email}.`);

  console.log(`Account: ${user.email}`);
  console.log(`Two-step sign-in: ${user.totpEnabled ? "on" : "off"}`);
  console.log(`Password last changed: ${user.passwordChangedAt ?? "never (still the seeded one)"}`);

  if (!setPassword && !disable2fa) {
    console.log("\nNothing to do. Add --set-password and/or --disable-2fa.");
    return;
  }

  let passwordHash: string | undefined;
  if (setPassword) {
    const next = assertNewPassword(process.env.NEW_ADMIN_PASSWORD, user.email);
    passwordHash = await hashPassword(next);
    console.log(`\nWould set a new password (${next.length} characters, from NEW_ADMIN_PASSWORD).`);
  }
  if (disable2fa) console.log(`${setPassword ? "" : "\n"}Would switch two-step sign-in off and delete its secret and recovery codes.`);
  console.log("Would sign every device out.");

  if (!apply) {
    console.log("\nDry run — nothing was changed. Run again with --apply.");
    return;
  }

  if (passwordHash) await repos.adminUsers.patch(user.id, { passwordHash, passwordChangedAt: new Date().toISOString() });
  if (disable2fa) {
    await repos.adminUsers.patch(user.id, { totpEnabled: false }, ["totpSecret", "totpPendingSecret", "totpLastStep", "recoveryCodes"]);
  }
  await repos.adminUsers.bumpTokenVersion(user.id);
  console.log("\nDone. Sign in again; if two-step was switched off, switch it back on from the Security screen.");
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
