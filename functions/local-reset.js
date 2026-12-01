const { applicationDefault, initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { initializeFirestore } = require("firebase-admin/firestore");
const { HttpsError } = require("firebase-functions/v2/https");
const { resetStudentPasswords } = require("./reset-student-passwords");

const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const localHost = /^(localhost|127[.]0[.]0[.]1|\[::1\])(:\d+)?$/i;

function createLocalReset(projectId) {
  let services;
  return async (request, response) => {
    let result;
    try {
      const host = request.headers.host ?? "";
      if (!loopback.has(request.socket.remoteAddress) || !localHost.test(host) ||
        ![`http://${host}`, `https://${host}`].includes(request.headers.origin) || request.method !== "POST") {
        throw new HttpsError("permission-denied", "Reset lokal hanya tersedia di komputer ini.");
      }
      const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? "")?.[1];
      if (!token) throw new HttpsError("unauthenticated", "Masuk sebagai Teacher.");
      if (process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.FIRESTORE_EMULATOR_HOST) {
        throw new HttpsError("unavailable", "Layanan reset lokal belum memiliki akses administrator Firebase.");
      }
      if (!services) {
        const app = initializeApp({ projectId, credential: applicationDefault() }, "ruang-grading-local-reset");
        services = { auth: getAuth(app), db: initializeFirestore(app, { preferRest: true }) };
      }
      let caller;
      try {
        caller = await services.auth.verifyIdToken(token, true);
      } catch {
        throw new HttpsError("unauthenticated", "Sesi Firebase tidak valid. Masuk kembali sebagai Teacher.");
      }
      let body = "";
      for await (const text of request) {
        body += text;
        if (body.length > 4096) throw new HttpsError("invalid-argument", "Permintaan terlalu besar.");
      }
      let payload;
      try {
        payload = JSON.parse(body);
      } catch {
        throw new HttpsError("invalid-argument", "Format permintaan tidak valid.");
      }
      result = { result: await resetStudentPasswords(services, { auth: { uid: caller.uid, token: caller }, data: payload?.data }) };
      response.statusCode = 200;
    } catch (error) {
      const failure = error instanceof HttpsError ? error
        : new HttpsError("internal", "Layanan reset lokal gagal menghubungi Firebase.");
      result = { error: failure.toJSON() };
      response.statusCode = failure.httpErrorCode.status;
    }
    response.setHeader("Content-Type", "application/json");
    response.setHeader("Cache-Control", "no-store");
    response.end(JSON.stringify(result));
  };
}

module.exports = { createLocalReset };
