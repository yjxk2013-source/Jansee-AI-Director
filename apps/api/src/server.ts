import { buildApp } from "./app.js";

const port = Number(process.env.API_PORT ?? 4100);
const host = process.env.API_HOST ?? "127.0.0.1";
const origins = (process.env.WEB_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const app = buildApp({
  allowedOrigins: origins,
  logLevel: process.env.LOG_LEVEL ?? "info",
  production: process.env.NODE_ENV === "production",
});

try {
  await app.listen({ port, host });
} catch (error) {
  app.log.error(error, "API startup failed");
  process.exitCode = 1;
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    app.log.info({ signal }, "shutting down");
    await app.close();
    process.exit(0);
  });
}
