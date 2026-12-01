import { existsSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const require = createRequire(import.meta.url);

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ["VITE_FIREBASE_", "FIREBASE_RESET_ADC"]);
  const localStudentReset: Plugin = {
    name: "local-student-reset",
    configureServer(server) {
      const projectId = env.VITE_FIREBASE_PROJECT_ID;
      if (!projectId || env.VITE_FIREBASE_EMULATORS === "true") return;
      const credentials = process.env.GOOGLE_APPLICATION_CREDENTIALS || env.FIREBASE_RESET_ADC;
      let reset: ((request: IncomingMessage, response: ServerResponse) => Promise<void>) | undefined;
      server.middlewares.use("/__firebase/resetStudentPasswords", async (request, response) => {
        if (!reset && credentials && existsSync(credentials)) {
          try {
            process.env.GOOGLE_APPLICATION_CREDENTIALS = credentials;
            const { createLocalReset } = require("./functions/local-reset.js");
            reset = createLocalReset(projectId);
          } catch (error) {
            server.config.logger.error(`Layanan reset lokal gagal dimuat: ${String(error)}`);
          }
        }
        if (reset) return await reset(request, response);
        response.statusCode = 503;
        response.setHeader("Content-Type", "application/json");
        response.setHeader("Cache-Control", "no-store");
        response.end(JSON.stringify({ error: {
          status: "UNAVAILABLE",
          message: "Layanan reset lokal belum siap. Periksa kredensial administrator dan dependensi functions.",
        } }));
      });
    },
  };
  return { plugins: [react(), localStudentReset] };
});
