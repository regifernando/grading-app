const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const { logger } = require("firebase-functions");
const { HttpsError } = require("firebase-functions/v2/https");
const TEACHER_EMAIL = /^([a-f0-9]{64})@teacher[.]ruanggrading[.]invalid$/;
const STUDENT_EMAIL = /^[a-f0-9]{64}@student[.]ruanggrading[.]invalid$/;
const NIM = /^[A-Z0-9][A-Z0-9.-]{0,63}$/;
const DOC_ID = /^[^/]{1,256}$/;
const DEFAULT_PASSWORD = "123456";
const TIMEOUT_SECONDS = 300;

function ownsActiveCourse(course, teacherUid) {
  return course?.ownerId === teacherUid && !course.archived && !course.deleting;
}

async function resetAccount({ auth, db }, { uid, nim, row }, teacherUid, teacherKey) {
  const profileRef = db.doc(`studentProfiles/${uid}`);
  const indexRef = db.doc(`studentLoginOptions/${nim}/teachers/${teacherKey}`);
  const setupRef = db.doc(`studentSetup/${nim}/teachers/${teacherKey}`);
  const courseRef = row.parent.parent;
  const membershipRef = profileRef.collection("classes").doc(courseRef.id);
  const index = (await indexRef.get()).data();
  if (index?.uid !== uid || !STUDENT_EMAIL.test(index.email ?? "")) return "ownership";

  const student = await auth.getUser(uid);
  if (student.email !== index.email) return "ownership";
  if (student.disabled) return "disabled";

  const now = Date.now();
  const lock = Timestamp.fromMillis(now + (TIMEOUT_SECONDS + 30) * 1000);
  const status = await db.runTransaction(async (tx) => {
    const [profileSnap, indexSnap, rowSnap, courseSnap, membershipSnap] =
      await tx.getAll(profileRef, indexRef, row, courseRef, membershipRef);
    const profile = profileSnap.data();
    const roster = rowSnap.data();
    if (profile?.teacherUid !== teacherUid || profile?.teacherKey !== teacherKey || profile?.nim !== nim ||
      indexSnap.data()?.uid !== uid || indexSnap.data()?.email !== student.email ||
      roster?.accountUid !== uid || roster?.nim !== nim || membershipSnap.data()?.studentId !== row.id ||
      !ownsActiveCourse(courseSnap.data(), teacherUid)) return "ownership";
    if (profile.passwordResetUntil?.toMillis() > Date.now()) return "busy";
    tx.set(setupRef, { uid, email: student.email });
    tx.update(profileRef, {
      firstLogin: true, passwordResetUntil: lock, passwordResetAt: Math.floor(now / 1000),
    });
    return "locked";
  });
  if (status !== "locked") return status;

  try {
    await auth.updateUser(uid, { password: DEFAULT_PASSWORD });
  } finally {
    await db.runTransaction(async (tx) => {
      const profile = (await tx.get(profileRef)).data();
      if (profile?.passwordResetUntil?.isEqual(lock)) {
        tx.update(profileRef, { passwordResetUntil: FieldValue.delete() });
      }
    });
  }
  return "reset";
}

async function resetStudentPasswords(services, { auth: caller, data }) {
  const { db } = services;
  if (!caller) throw new HttpsError("unauthenticated", "Masuk sebagai Teacher.");
  const match = TEACHER_EMAIL.exec(caller.token.email ?? "");
  if (!match || caller.token.firebase?.sign_in_provider !== "password") {
    throw new HttpsError("permission-denied", "Reset hanya tersedia untuk Teacher.");
  }
  const teacherUid = caller.uid;
  let rows;
  if (data?.mode === "single" && typeof data.courseId === "string" && typeof data.studentId === "string" &&
    DOC_ID.test(data.courseId) && DOC_ID.test(data.studentId)) {
    const course = db.collection("courses").doc(data.courseId);
    if (!ownsActiveCourse((await course.get()).data(), teacherUid)) {
      throw new HttpsError("permission-denied", "Hanya Teacher pemilik mata kuliah aktif yang dapat mereset akun.");
    }
    const student = await course.collection("students").doc(data.studentId).get();
    if (!student.exists) throw new HttpsError("not-found", "Mahasiswa sudah tidak ada di kelas ini.");
    rows = [student];
  } else if (data?.mode === "all") {
    const courses = await db.collection("courses").where("ownerId", "==", teacherUid).get();
    const rosters = await Promise.all(courses.docs.filter((course) => ownsActiveCourse(course.data(), teacherUid))
      .map((course) => course.ref.collection("students").get()));
    rows = rosters.flatMap((roster) => roster.docs);
  } else {
    throw new HttpsError("invalid-argument", "Pilih satu mahasiswa atau semua akun Student.");
  }

  const accounts = new Map();
  const skippedNims = new Set();
  for (const row of rows) {
    const { nim, accountUid: uid } = row.data();
    if (typeof nim !== "string" || !NIM.test(nim)) continue;
    if (typeof uid !== "string" || !DOC_ID.test(uid)) {
      skippedNims.add(nim);
      continue;
    }
    const key = `${uid}/${nim}`;
    const account = accounts.get(key);
    if (account) account.rows.push(row.ref);
    else accounts.set(key, { uid, nim, rows: [row.ref] });
  }

  const result = { reset: 0, failures: [] };
  for (const { nim } of accounts.values()) skippedNims.delete(nim);
  for (const nim of skippedNims) result.failures.push({ nim, reason: "unlinked" });
  const pending = [...accounts.values()];
  for (let offset = 0; offset < pending.length; offset += 8) {
    await Promise.all(pending.slice(offset, offset + 8).map(async ({ uid, nim, rows: accountRows }) => {
      let reason = "ownership";
      try {
        for (const row of accountRows) {
          reason = await resetAccount(services, { uid, nim, row }, teacherUid, match[1]);
          if (reason !== "ownership") break;
        }
      } catch (error) {
        reason = error.code === "auth/user-not-found" ? "missing" : "service";
        if (reason === "service") logger.error("Reset Student gagal", { code: error.code });
      }
      if (reason === "reset") result.reset++;
      else result.failures.push({ nim, reason });
    }));
  }
  return result;
}

module.exports = { resetStudentPasswords, TIMEOUT_SECONDS };
