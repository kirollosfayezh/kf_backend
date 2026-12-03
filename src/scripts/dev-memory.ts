/**
 * Runs the real server against a throwaway in-memory MongoDB, seeded with the
 * admin account from .env. For local development when you don't have MongoDB
 * installed — nothing persists between restarts.
 * Usage: npm run dev:memory
 */
import { MongoMemoryServer } from "mongodb-memory-server";
import { createServer } from "node:http";

async function main() {
  // DEV_MEMORY_MONGO_PORT pins the port, so a script run from another shell
  // (an importer, a migration) can be tried against this throwaway database
  // with MONGODB_URI=mongodb://127.0.0.1:<port>/kf_dev_memory instead of prod.
  const port = Number(process.env.DEV_MEMORY_MONGO_PORT) || undefined;
  const mongo = await MongoMemoryServer.create(port ? { instance: { port } } : undefined);
  process.env.MONGODB_URI = mongo.getUri("kf_dev_memory");

  const { env, PUBLIC_DEFAULT_PASSWORD } = await import("../config/env.js");
  const { connectDb } = await import("../db/connect.js");
  const { app } = await import("../app.js");
  const { initIo } = await import("../realtime/io.js");
  const { repos } = await import("../repositories/index.js");
  const { hashPassword } = await import("../shared/services/auth.service.js");

  await connectDb();

  const email = env.superadminEmail.trim().toLowerCase();
  await repos.adminUsers.create({
    email,
    passwordHash: await hashPassword(env.superadminPassword),
    role: "admin",
    createdAt: new Date().toISOString(),
  });

  // Populate the throwaway database so the site and dashboard have real content
  // to render immediately.
  const { seedContent } = await import("./seed-content.js");
  await seedContent();

  // Backdated analytics, so the dashboard's charts have a realistic series to
  // render against in development. Throwaway database — nothing persists.
  const { seedAnalytics } = await import("./dev-seed-analytics.js");
  const events = await seedAnalytics();
  console.log(`analytics: ${events} sample events`);

  const httpServer = createServer(app);
  initIo(httpServer);
  httpServer.listen(env.port, () => {
    console.log(`kf-api (in-memory MongoDB) listening on http://localhost:${env.port}`);
    // The password is printed only when it is the public development default —
    // a real one from .env has no business in a terminal's scrollback.
    const shown = env.superadminPassword === PUBLIC_DEFAULT_PASSWORD ? env.superadminPassword : "(the SUPERADMIN_PASSWORD from your environment)";
    console.log(`admin login: ${email} / ${shown}`);
  });

  const shutdown = async () => {
    httpServer.close();
    await mongo.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
