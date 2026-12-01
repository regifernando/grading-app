import { FirebaseError } from "firebase/app";
import { createUserWithEmailAndPassword, deleteUser, EmailAuthProvider, reauthenticateWithCredential, signInWithEmailAndPassword, updatePassword, type User } from "firebase/auth";
import { collection, doc, getDocFromServer, getDocsFromServer, query, runTransaction, serverTimestamp, setDoc, where } from "firebase/firestore";
import { httpsCallable, httpsCallableFromURL } from "firebase/functions";
import { firebase, temporaryAuth, temporaryFirestore } from "./firebase";
import { normalizeNim, validNim } from "./roster";
import type { Student } from "./types";

const teacherDomain = "teacher.ruanggrading.invalid";
const studentDomain = "student.ruanggrading.invalid";
export const STUDENT_DEFAULT_PASSWORD = "123456";
export const MIN_PASSWORD_LENGTH = 10;
export type Role = "teacher" | "student";
export type StudentPasswordReset = { mode: "single"; courseId: string; studentId: string } | { mode: "all" };
export type StudentPasswordResetResult = {
  reset: number;
  failures: { nim: string; reason: "unlinked" | "ownership" | "disabled" | "busy" | "missing" | "service" }[];
};

export class AccountError extends Error {}
export class StudentSetupPermissionError extends AccountError {}

function connection() {
  if (!firebase) throw new AccountError("Firebase belum dikonfigurasi.");
  return firebase;
}

function checkNim(nim: string) {
  const normalized = nim.trim().toUpperCase();
  if (!validNim(normalized)) throw new AccountError("Masukkan NIM yang valid.");
  return normalized;
}

async function emailFor(key: string, domain: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const id = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${id}@${domain}`;
}

export function accountRole(user: User): Role | null {
  if (!user.providerData.some(({ providerId }) => providerId === "password")) return null;
  if (user.email?.endsWith(`@${teacherDomain}`)) return "teacher";
  if (user.email?.endsWith(`@${studentDomain}`)) return "student";
  return null;
}

function checkNewPassword(password: string) {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new AccountError(`Password baru minimal ${MIN_PASSWORD_LENGTH} karakter.`);
  }
}

export async function registerTeacher(rawNim: string, password: string) {
  const nim = checkNim(rawNim);
  checkNewPassword(password);
  const { auth } = connection();
  await createUserWithEmailAndPassword(auth, await emailFor(nim, teacherDomain), password);
}

function studentLoginOptions(nim: string) {
  return collection(connection().db, "studentLoginOptions", nim, "teachers");
}

function setupPath(nim: string, teacherKey: string) {
  return doc(connection().db, "studentSetup", nim, "teachers", teacherKey);
}

type PendingStudent = { uid: string; email: string; token?: string; passwordToken?: string };
type InitialPasswordMigration = "updated" | "unchanged" | "rejected";

function currentTeacher() {
  const { auth } = connection();
  const teacher = auth.currentUser;
  if (!teacher?.email || accountRole(teacher) !== "teacher") throw new AccountError("Masuk sebagai Teacher pemilik kelas.");
  return { uid: teacher.uid, key: teacher.email.split("@")[0] };
}

export async function resetStudentPasswords(request: StudentPasswordReset) {
  currentTeacher();
  const { functions } = connection();
  const local = import.meta.env.DEV && import.meta.env.VITE_FIREBASE_EMULATORS !== "true" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname);
  const options = { timeout: 310_000 };
  const reset = local
    ? httpsCallableFromURL<StudentPasswordReset, StudentPasswordResetResult>(functions,
      new URL("/__firebase/resetStudentPasswords", window.location.origin).href, options)
    : httpsCallable<StudentPasswordReset, StudentPasswordResetResult>(functions, "resetStudentPasswords", options);
  return (await reset(request)).data;
}

function invalidCredential(error: unknown) {
  return error instanceof FirebaseError &&
    ["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"].includes(error.code);
}

export async function signInByNim(role: Role, rawNim: string, password: string) {
  const nim = checkNim(role === "student" ? normalizeNim(rawNim) : rawNim);
  const { auth, db } = connection();
  if (role === "teacher") {
    await signInWithEmailAndPassword(auth, await emailFor(nim, teacherDomain), password);
    return;
  }
  const addresses = new Set<string>();
  const tryLogin = async (address: unknown) => {
    if (typeof address !== "string" || !address || addresses.has(address)) return false;
    addresses.add(address);
    try {
      await signInWithEmailAndPassword(auth, address, password);
      const user = auth.currentUser;
      if (user && password !== STUDENT_DEFAULT_PASSWORD) void connectStudentClasses(user, nim, password).catch(() => {});
      return true;
    } catch (error) {
      if (!invalidCredential(error)) throw error;
      return false;
    }
  };
  const legacy = await getDocFromServer(doc(db, "studentLogins", nim));
  if (await tryLogin(legacy.data()?.email)) return;
  for (const account of (await getDocsFromServer(studentLoginOptions(nim))).docs) {
    if (await tryLogin(account.data().email)) return;
  }
  if (!addresses.size) {
    throw new AccountError("Akun Student untuk NIM ini belum tersedia. Periksa NIM sesuai daftar kelas atau minta Teacher menyinkronkan akun.");
  }
  throw new AccountError(password === STUDENT_DEFAULT_PASSWORD
    ? "Password awal 123456 belum diterima. Jika sudah pernah mengubah password, gunakan password pribadi. Jika belum, minta Teacher menyinkronkan akun."
    : "NIM atau password tidak cocok.");
}

export type Enrollment = { courseId: string; studentId: string };

export async function connectStudentClasses(user: User, rawNim: string, password: string) {
  if (accountRole(user) !== "student") throw new AccountError("Masuk sebagai Student untuk menggabungkan kelas.");
  const nim = checkNim(rawNim);
  const { db } = connection();
  const [legacy, scoped, linked] = await Promise.all([
    getDocFromServer(doc(db, "studentLogins", nim)),
    getDocsFromServer(studentLoginOptions(nim)),
    getDocsFromServer(collection(db, "studentConnections", user.uid, "sources")),
  ]);
  const excluded = new Set([user.uid, ...linked.docs.map((entry) => entry.id)]);
  const accounts = [legacy, ...scoped.docs].map((entry) => entry.data())
    .filter((entry) => typeof entry?.email === "string" && typeof entry?.uid === "string" && !excluded.has(entry.uid));
  const emails = [...new Set(accounts.map((entry) => entry!.email as string).filter((email) => email !== user.email))];
  if (!emails.length) throw new AccountError("Tidak ada akun Student lain untuk NIM ini yang perlu ditautkan.");
  const temporary = temporaryAuth();
  const sourceDb = temporaryFirestore(temporary.auth);
  let added = 0;
  let mustChange = false;
  try {
    for (const email of emails) {
      let source: User;
      try {
        ({ user: source } = await signInWithEmailAndPassword(temporary.auth, email, password));
      } catch (error) {
        if (invalidCredential(error)) continue;
        if (added) break;
        throw error;
      }
      if (excluded.has(source.uid) || accountRole(source) !== "student") continue;
      const profile = (await getDocFromServer(doc(sourceDb, "studentProfiles", source.uid))).data();
      if (profile?.nim !== nim) continue;
      if (profile.firstLogin === true) { mustChange = true; continue; }
      await setDoc(doc(db, "studentConnections", source.uid, "sources", user.uid), { joinedAt: serverTimestamp() });
      await setDoc(doc(sourceDb, "studentConnections", user.uid, "sources", source.uid), { joinedAt: serverTimestamp() });
      excluded.add(source.uid);
      added++;
    }
  } finally {
    await temporary.dispose();
  }
  if (!added) throw new AccountError(mustChange
    ? "Akun tersebut masih memakai password awal. Masuk ke akun itu dan ubah password terlebih dahulu."
    : "Password tidak cocok dengan akun Student lain untuk NIM ini.");
}

export async function changeStudentPassword(user: User, current: string, password: string) {
  if (!user.email || accountRole(user) !== "student") throw new AccountError("Masuk sebagai Student untuk mengubah password.");
  checkNewPassword(password);
  if (password === current) throw new AccountError("Password baru harus berbeda dari password saat ini.");
  const { db } = connection();
  const profileRef = doc(db, "studentProfiles", user.uid);
  const profile = (await getDocFromServer(profileRef)).data();
  if (profile?.passwordResetUntil?.toMillis() > Date.now()) {
    throw new AccountError("Teacher sedang mereset password akun ini. Coba lagi setelah reset selesai.");
  }
  const pending = profile?.firstLogin === true ? setupPath(profile.nim, profile.teacherKey) : null;
  const setup = pending ? (await getDocFromServer(pending)).data() as PendingStudent | undefined : undefined;
  if (pending && (!setup || setup.uid !== user.uid)) throw new AccountError("Data akun Student belum siap.");
  try {
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, current));
  } catch (error) {
    if (current !== STUDENT_DEFAULT_PASSWORD || !setup?.token || setup.passwordToken || !invalidCredential(error)) throw error;
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, `${current}:${setup.token}`));
  }
  await updatePassword(user, password);
  if (pending && profile) {
    try {
      await runTransaction(db, async (tx) => {
        const currentProfile = await tx.get(profileRef);
        if (currentProfile.data()?.firstLogin !== true) return;
        const login = doc(studentLoginOptions(profile.nim), profile.teacherKey);
        const indexed = await tx.get(login);
        tx.update(profileRef, { firstLogin: false });
        if (!indexed.exists()) tx.set(login, { email: user.email, uid: user.uid });
        tx.delete(pending);
      });
    } catch {
      throw new AccountError("Password sudah berubah, tetapi akun belum selesai disiapkan. Ulangi menggunakan password yang baru sebagai password saat ini.");
    }
  }
}

// Reuse a legacy account only when it already has a class with this Teacher.
async function linkLegacyStudent(nim: string, courseId: string, studentId: string, teacherUid: string) {
  const { db } = connection();
  const uid = (await getDocFromServer(doc(db, "studentLogins", nim))).data()?.uid;
  if (typeof uid !== "string" || !uid) return false;
  const courses = await getDocsFromServer(query(collection(db, "courses"), where("ownerId", "==", teacherUid)));
  const active = courses.docs.filter((entry) => !entry.data().archived && !entry.data().deleting);
  const enrollments = await Promise.all(active.map((entry) =>
    getDocFromServer(doc(db, "studentProfiles", uid, "classes", entry.id))));
  const target = enrollments.find((entry) => entry.id === courseId);
  const anchor = target?.exists() ? target : enrollments.find((entry) => entry.exists());
  if (!anchor) return false;
  const rosterEntry = doc(db, "courses", courseId, "students", studentId);
  const membership = doc(db, "studentProfiles", uid, "classes", courseId);

  await runTransaction(db, async (tx) => {
    const roster = (await tx.get(rosterEntry)).data();
    const existing = await tx.get(membership);
    if (!roster || roster.nim !== nim || (roster.accountUid && roster.accountUid !== uid)) {
      throw new AccountError("Mahasiswa sudah berubah atau terhubung ke akun lain.");
    }
    if (existing.exists() && existing.data().studentId !== studentId) {
      throw new AccountError("NIM ini sudah tertaut ke baris lain di kelas.");
    }
    if (roster.accountUid !== uid || roster.accountMode !== "password") {
      tx.update(rosterEntry, { accountUid: uid, accountMode: "password" });
    }
    if (!existing.exists()) {
      tx.set(membership, { studentId, joinedAt: serverTimestamp(), sourceCourseId: anchor.id });
    }
  });
  return true;
}

async function migrateInitialPassword(pending: ReturnType<typeof setupPath>, oldSetup: PendingStudent): Promise<InitialPasswordMigration> {
  const { db } = connection();
  const temporary = temporaryAuth();
  try {
    const oldPasswords = [
      ...(oldSetup.passwordToken ? [`Rg!${oldSetup.passwordToken}`] : []),
      ...(oldSetup.token ? [`${STUDENT_DEFAULT_PASSWORD}:${oldSetup.token}`] : []),
    ];
    for (const password of [...oldPasswords, STUDENT_DEFAULT_PASSWORD]) {
      let user: User;
      try {
        ({ user } = await signInWithEmailAndPassword(temporary.auth, oldSetup.email, password));
      } catch (error) {
        if (invalidCredential(error)) continue;
        throw error;
      }
      if (user.uid !== oldSetup.uid) throw new AccountError("Data akun Student tidak cocok.");
      const latest = (await getDocFromServer(pending)).data() as PendingStudent | undefined;
      if (latest?.uid !== oldSetup.uid || (!latest.token && !latest.passwordToken)) return "unchanged";
      const passwordChanged = password !== STUDENT_DEFAULT_PASSWORD;
      if (passwordChanged) await updatePassword(user, STUDENT_DEFAULT_PASSWORD);
      try {
        await runTransaction(db, async (tx) => {
          const current = (await tx.get(pending)).data() as PendingStudent | undefined;
          if (current?.uid === oldSetup.uid && (current.token || current.passwordToken)) {
            tx.set(pending, { uid: current.uid, email: current.email });
          }
        });
      } catch (error) {
        // Older rules can block cleanup even after Auth has accepted the new password.
        if (!(error instanceof FirebaseError) || error.code !== "permission-denied") throw error;
      }
      return passwordChanged ? "updated" : "unchanged";
    }
    // A password change can finish in Auth while the profile update is still pending.
    // Without the original credential, leave that personal password intact.
    const latest = (await getDocFromServer(pending)).data() as PendingStudent | undefined;
    return latest?.uid === oldSetup.uid && (latest.token || latest.passwordToken) ? "rejected" : "unchanged";
  } finally {
    await temporary.dispose();
  }
}

export async function provisionStudent(courseId: string, student: Student, repairMembership = false) {
  const nim = checkNim(student.nim);
  const { db } = connection();
  const { uid: teacherUid, key: teacherKey } = currentTeacher();
  const login = doc(studentLoginOptions(nim), teacherKey);
  const pending = setupPath(nim, teacherKey);
  const rosterEntry = doc(db, "courses", courseId, "students", student.id);
  const [existing, existingSetup] = await Promise.all([
    getDocFromServer(login),
    getDocFromServer(pending).catch((error) => {
      if (error instanceof FirebaseError && error.code === "permission-denied") {
        throw new StudentSetupPermissionError("Akses penyiapan akun Student ditolak.");
      }
      throw error;
    }),
  ]);
  const oldSetup = existingSetup.data() as PendingStudent | undefined;
  const migration = oldSetup && (oldSetup.token || oldSetup.passwordToken)
    ? await migrateInitialPassword(pending, oldSetup) : "unchanged";
  const outcome = { changed: migration === "updated", needsLoginCheck: migration === "rejected" };
  if (repairMembership && student.accountMode === "password" && student.accountUid) {
    const membership = await getDocFromServer(doc(db, "studentProfiles", student.accountUid, "classes", courseId));
    if (membership.data()?.studentId === student.id && (existing.exists() || !oldSetup)) return outcome;
  }

  const link = async (candidate?: PendingStudent) => runTransaction(db, async (tx) => {
    const ready = await tx.get(login);
    const setup = await tx.get(pending);
    const account = ready.data() ?? setup.data() ?? candidate;
    if (!account) throw new AccountError("Akun Student tidak tersedia. Coba lagi.");
    if (candidate && (ready.exists() || setup.exists())) throw new AccountError("Akun sudah dibuat. Coba lagi untuk menghubungkannya.");
    const uid = account.uid as string;
    const roster = await tx.get(rosterEntry);
    if (!roster.exists() || roster.data().nim !== nim) throw new AccountError("Mahasiswa sudah berubah. Muat ulang daftar kelas.");
    const linkedUid = roster.data().accountUid;
    if (linkedUid && linkedUid !== uid) throw new AccountError("Mahasiswa ini sudah terhubung ke akun lain.");
    const membership = doc(db, "studentProfiles", uid, "classes", courseId);
    const enrolled = linkedUid && repairMembership ? await tx.get(membership) : undefined;
    if (enrolled?.exists() && enrolled.data().studentId !== student.id) {
      throw new AccountError("NIM ini sudah tertaut ke baris lain di kelas.");
    }
    if (candidate) {
      tx.set(pending, candidate);
      tx.set(doc(db, "studentProfiles", uid), { nim, teacherUid, teacherKey, courseId, studentId: student.id, firstLogin: true });
    }
    if (!ready.exists()) tx.set(login, { uid, email: account.email });
    if (linkedUid !== uid || roster.data().accountMode !== "password") {
      tx.update(rosterEntry, { accountUid: uid, accountMode: "password" });
    }
    if (!linkedUid || (repairMembership && !enrolled?.exists())) {
      tx.set(membership, { studentId: student.id, joinedAt: serverTimestamp() });
    }
  });

  if (existing.exists() || oldSetup) {
    await link();
    return { ...outcome, changed: true };
  }
  if (await linkLegacyStudent(nim, courseId, student.id, teacherUid)) return { ...outcome, changed: true };
  const temporary = temporaryAuth();
  try {
    const email = await emailFor(crypto.randomUUID(), studentDomain);
    const { user } = await createUserWithEmailAndPassword(temporary.auth, email, STUDENT_DEFAULT_PASSWORD);
    try {
      await link({ uid: user.uid, email });
    } catch (error) {
      const saved = await Promise.all([getDocFromServer(login), getDocFromServer(pending)]).catch(() => undefined);
      if (!saved) throw error;
      if (!saved.some((entry) => entry.data()?.uid === user.uid)) {
        await deleteUser(user).catch(() => {});
        if (!saved[0].exists()) throw error;
      }
      await link();
    }
    return { ...outcome, changed: true };
  } finally {
    await temporary.dispose();
  }
}

export async function verifyStudentLogin(courseId: string, studentId: string) {
  const { db } = connection();
  const { key } = currentTeacher();
  const row = await getDocFromServer(doc(db, "courses", courseId, "students", studentId));
  if (!row.exists()) throw new AccountError("Mahasiswa sudah tidak ada di kelas ini.");
  const student = { ...row.data(), id: row.id } as Student;
  const preparation = await provisionStudent(courseId, student, true);

  const nim = checkNim(student.nim);
  const [roster, setup, scoped] = await Promise.all([
    getDocFromServer(row.ref),
    getDocFromServer(setupPath(nim, key)),
    getDocFromServer(doc(studentLoginOptions(nim), key)),
  ]);
  const uid = roster.data()?.accountUid;
  const scopedAccount = scoped.data();
  const account = scopedAccount?.uid === uid ? scopedAccount
    : (await getDocFromServer(doc(db, "studentLogins", nim))).data();
  if (!uid || !account || account.uid !== uid || typeof account.email !== "string") {
    throw new AccountError("Pendaftaran kelas dan akun login untuk NIM ini tidak cocok.");
  }
  const pendingMessage = `Firebase menolak password awal untuk NIM ${nim}. Akun masih tercatat dalam penyiapan. Administrator Firebase perlu memeriksa akun ini di Authentication.`;
  const samePendingAccount = setup.data()?.uid === uid;
  if (preparation.needsLoginCheck && samePendingAccount) throw new AccountError(pendingMessage);

  const temporary = temporaryAuth();
  try {
    const { user } = await signInWithEmailAndPassword(temporary.auth, account.email, STUDENT_DEFAULT_PASSWORD);
    if (user.uid !== uid) throw new AccountError("Firebase Authentication mengembalikan akun yang berbeda.");
    return `Firebase menerima ${STUDENT_DEFAULT_PASSWORD} untuk NIM ${nim}.`;
  } catch (error) {
    if (!invalidCredential(error)) throw error;
    if (samePendingAccount) throw new AccountError(pendingMessage);
    throw new AccountError(`Firebase menolak password awal untuk NIM ${nim}. Gunakan password pribadi jika sudah dibuat. Jika lupa, hubungi administrator Firebase untuk pemulihan.`);
  } finally {
    await temporary.dispose();
  }
}
