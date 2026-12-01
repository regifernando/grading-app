const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");
const { onCall } = require("firebase-functions/v2/https");
const { resetStudentPasswords, TIMEOUT_SECONDS } = require("./reset-student-passwords");

const app = initializeApp();
const services = { auth: getAuth(app), db: getFirestore(app) };
exports.resetStudentPasswords = onCall({ timeoutSeconds: TIMEOUT_SECONDS },
  (request) => resetStudentPasswords(services, request));
