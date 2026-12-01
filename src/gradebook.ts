import { FirebaseError } from "firebase/app";
import {
  addDoc, collection, deleteDoc, deleteField, doc, FieldPath, getDocFromServer, getDocsFromServer, limit, onSnapshot, orderBy, query, runTransaction,
  serverTimestamp, setDoc, updateDoc, where, writeBatch, type DocumentReference,
} from "firebase/firestore";
import { uid } from "./calc";
import { AccountError, provisionStudent, StudentSetupPermissionError } from "./accounts";
import { firebase } from "./firebase";
import { GroupGradeError, groupGradeEntries } from "./groups";
import { normalizeNim, validNim } from "./roster";
import type { AssessmentMark, Category, Course, GroupPlan, Student, StudentIdentity } from "./types";

const storageKey = "gradebook.local.v1";
const storageEvent = "gradebook:updated";
type LocalData = { courses: Course[]; students: Record<string, Student[]>; groupPlans?: Record<string, GroupPlan[]> };

function readLocal(): LocalData {
  const stored = localStorage.getItem(storageKey);
  return stored ? JSON.parse(stored) : { courses: [], students: {} };
}

function updateLocal(update: (data: LocalData) => void) {
  const data = readLocal();
  update(data);
  localStorage.setItem(storageKey, JSON.stringify(data));
  window.dispatchEvent(new Event(storageEvent));
}

function watchLocal<T>(select: (data: LocalData) => T, receive: (value: T) => void) {
  const refresh = () => receive(select(readLocal()));
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) refresh();
  };
  refresh();
  window.addEventListener(storageEvent, refresh);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(storageEvent, refresh);
    window.removeEventListener("storage", onStorage);
  };
}

export function watchCourses(ownerId: string, receive: (courses: Course[]) => void, onError: () => void) {
  if (!firebase) return watchLocal((data) => data.courses, receive);
  const courses = query(collection(firebase.db, "courses"), where("ownerId", "==", ownerId));
  return onSnapshot(courses, (snap) =>
    receive(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Course, "id">) }))), onError
  );
}

export async function addCourse(course: Omit<Course, "id">) {
  if (firebase) {
    const courses = collection(firebase.db, "courses");
    const id = `${course.ownerId}~${doc(courses).id}`;
    await setDoc(doc(courses, id), { ...course, createdAt: serverTimestamp() });
    return id;
  }
  const id = uid();
  updateLocal((data) => data.courses.push({ ...course, id }));
  return id;
}

export function watchGroupPlans(courseId: string, receive: (plans: GroupPlan[]) => void, onError: () => void) {
  if (!firebase) return watchLocal((data) => data.groupPlans?.[courseId] ?? [], receive);
  return onSnapshot(collection(firebase.db, "courses", courseId, "groupPlans"), (snapshot) =>
    receive(snapshot.docs.map((entry) => ({ ...(entry.data() as Omit<GroupPlan, "id">), id: entry.id }))), onError);
}

export class GroupPlanConflictError extends Error {}
export class GroupGradeOverwriteError extends Error {
  constructor(readonly count: number) { super("Nilai mahasiswa sudah ada."); }
}

export async function saveGroupPlan(courseId: string, plan: GroupPlan, apply?: { overwrite: boolean }) {
  const { id, ...fields } = plan;
  const next = { ...fields, revision: plan.revision + 1 };
  if (firebase) {
    const { db } = firebase;
    const courseRef = doc(db, "courses", courseId);
    const ref = doc(courseRef, "groupPlans", id);
    return runTransaction(db, async (transaction) => {
      const current = await transaction.get(ref);
      if ((current.data()?.revision ?? 0) !== plan.revision) throw new GroupPlanConflictError();
      const course = apply || !current.exists() ? (await transaction.get(courseRef)).data() as Course | undefined : undefined;
      if (apply && (!course || course.archived || course.deleting)) throw new GroupGradeError("Mata kuliah sudah tidak aktif.");
      const grades = apply && course ? groupGradeEntries(plan, course.categories) : null;
      const markCourse = !current.exists() && !course?.hasGroupPlans;
      if (grades && grades.scores.size > 500 - 1 - Number(markCourse)) {
        throw new GroupGradeError("Terlalu banyak mahasiswa untuk satu penyimpanan. Terapkan nilai untuk sebagian kelompok dahulu.");
      }
      const students = grades ? await Promise.all([...grades.scores].map(async ([id, score]) => ({
        row: await transaction.get(doc(courseRef, "students", id)), score,
      }))) : [];
      if (students.some(({ row }) => !row.exists())) throw new GroupGradeError("Ada anggota yang sudah keluar dari kelas. Perbarui pembagian kelompok.");
      if (grades && apply && !apply.overwrite) {
        const overwriteCount = students.filter(({ row, score }) => {
          const previous = row.data()?.scores?.[grades.item.id];
          return previous != null && previous !== score;
        }).length;
        if (overwriteCount) throw new GroupGradeOverwriteError(overwriteCount);
      }
      if (markCourse) transaction.update(courseRef, { hasGroupPlans: true });
      if (grades) {
        for (const { row, score } of students) transaction.update(row.ref, new FieldPath("scores", grades.item.id), score);
      }
      transaction.set(ref, next);
      return students.length;
    });
  }
  let applied = 0;
  updateLocal((data) => {
    const course = data.courses.find((course) => course.id === courseId && !course.archived && !course.deleting);
    if (!course) throw new GroupPlanConflictError();
    const plans = (data.groupPlans ??= {})[courseId] ??= [];
    const index = plans.findIndex((entry) => entry.id === id);
    if ((plans[index]?.revision ?? 0) !== plan.revision) throw new GroupPlanConflictError();
    if (apply) {
      const { item, scores } = groupGradeEntries(plan, course.categories);
      const students = new Map((data.students[courseId] ?? []).map((student) => [student.id, student]));
      if ([...scores.keys()].some((studentId) => !students.has(studentId))) {
        throw new GroupGradeError("Ada anggota yang sudah keluar dari kelas. Perbarui pembagian kelompok.");
      }
      const overwriteCount = [...scores].filter(([studentId, score]) => {
        const previous = students.get(studentId)?.scores?.[item.id];
        return previous != null && previous !== score;
      }).length;
      if (!apply.overwrite && overwriteCount) throw new GroupGradeOverwriteError(overwriteCount);
      for (const [studentId, score] of scores) {
        const student = students.get(studentId)!;
        (student.scores ??= {})[item.id] = score;
      }
      applied = scores.size;
    }
    if (index < 0) plans.push({ id, ...next });
    else plans[index] = { id, ...next };
  });
  return applied;
}

export async function archiveCourse(id: string) {
  if (firebase) return updateDoc(doc(firebase.db, "courses", id), { archived: true });
  updateLocal((data) => {
    const course = data.courses.find((course) => course.id === id);
    if (course) course.archived = true;
  });
}

export class CourseDeletionRulesError extends Error {}

export async function permanentlyDeleteCourse(id: string) {
  if (!firebase) {
    updateLocal((data) => {
      data.courses = data.courses.filter((course) => course.id !== id);
      delete data.students[id];
      if (data.groupPlans) delete data.groupPlans[id];
    });
    return;
  }

  const { db } = firebase;
  const course = doc(db, "courses", id);
  const invitations = query(collection(db, "studentInvites"), where("courseId", "==", id));
  const groupPlans = collection(course, "groupPlans");
  // Older rules reject this query. Check before locking the class or removing any data.
  try {
    await getDocsFromServer(query(invitations, limit(1)));
  } catch (error) {
    if (error instanceof FirebaseError && error.code === "permission-denied") {
      throw new CourseDeletionRulesError("Firestore belum mengizinkan pemeriksaan data kelas. Publikasikan versi terbaru firestore.rules sebelum mencoba lagi. Penghapusan belum dimulai.");
    }
    throw error;
  }
  const hasGroupPlans = await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(course);
    if (snapshot.exists() && !snapshot.data().deleting) transaction.update(course, { deleting: true });
    return snapshot.data()?.hasGroupPlans === true;
  });

  const [roster, invites, plans] = await Promise.all([
    getDocsFromServer(collection(course, "students")),
    getDocsFromServer(invitations),
    hasGroupPlans ? getDocsFromServer(groupPlans) : null,
  ]);
  const classRecords = [...roster.docs, ...invites.docs];
  const nims = [...new Set(classRecords.map((record) => record.data().nim)
    .filter((nim): nim is string => typeof nim === "string").map(normalizeNim).filter(validNim))];

  // Keep the roster and invites until class links are removed so interrupted cleanup can be resumed.
  const batchSize = 20;
  const remove = async (refs: DocumentReference[]) => {
    const batch = writeBatch(db);
    for (const ref of refs) batch.delete(ref);
    await batch.commit();
  };
  for (let start = 0; start < nims.length; start += batchSize) {
    const logins = await Promise.all(nims.slice(start, start + batchSize)
      .map((nim) => getDocFromServer(doc(db, "studentLogins", nim))));
    const memberships = logins.flatMap((login) => {
      const uid = login.data()?.uid;
      return typeof uid === "string" && uid ? [doc(db, "studentProfiles", uid, "classes", id)] : [];
    });
    if (memberships.length) await remove(memberships);
  }
  const accountIds = [...new Set(roster.docs.map((record) => (record.data() as Student).accountUid)
    .filter((uid): uid is string => !!uid))];
  for (let start = 0; start < accountIds.length; start += batchSize) {
    await remove(accountIds.slice(start, start + batchSize)
      .map((uid) => doc(db, "studentProfiles", uid, "classes", id)));
  }
  const documents = [...classRecords, ...(plans?.docs ?? [])];
  for (let start = 0; start < documents.length; start += batchSize) {
    await remove(documents.slice(start, start + batchSize).map((record) => record.ref));
  }
  await deleteDoc(course);
}

export async function saveCategories(courseId: string, categories: Category[]) {
  if (firebase) return updateDoc(doc(firebase.db, "courses", courseId), { categories });
  updateLocal((data) => {
    const course = data.courses.find((course) => course.id === courseId);
    if (course) course.categories = categories;
  });
}

export function watchStudents(courseId: string, receive: (students: Student[]) => void, onError: () => void) {
  if (!firebase) {
    return watchLocal((data) => (data.students[courseId] ?? []).sort((a, b) => a.name.localeCompare(b.name, "id")), receive);
  }
  const students = query(collection(firebase.db, "courses", courseId, "students"), orderBy("name"));
  return onSnapshot(students, (snap) =>
    receive(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Student, "id">) }))), onError
  );
}

export async function addStudent(courseId: string, name: string, nim: string) {
  if (nim) {
    if (!validNim(normalizeNim(nim))) throw new Error("Format NIM tidak valid.");
    const added = await storeImportedStudents(courseId, [{ name, nim }]);
    if (!added) throw new Error("NIM sudah terdaftar di kelas ini.");
    return prepareStudentAccounts(courseId);
  }
  const student = { name, nim, scores: {}, bonus: 0 };
  if (firebase) {
    await addDoc(collection(firebase.db, "courses", courseId, "students"), { ...student, createdAt: serverTimestamp() });
    return null;
  }
  updateLocal((data) => {
    if (!data.courses.some((course) => course.id === courseId)) return;
    (data.students[courseId] ??= []).push({ ...student, id: uid() });
  });
  return null;
}

export async function importStudents(courseId: string, students: StudentIdentity[]) {
  const added = await storeImportedStudents(courseId, students);
  return { added, accounts: await prepareStudentAccounts(courseId) };
}

async function storeImportedStudents(courseId: string, students: StudentIdentity[]) {
  const incoming = new Map(students.map((student) => {
    const nim = normalizeNim(student.nim);
    return [nim, { ...student, nim, scores: {}, bonus: 0 }];
  }));
  if (!firebase) {
    let added = 0;
    updateLocal((data) => {
      if (!data.courses.some((course) => course.id === courseId)) throw new Error("Kelas tidak tersedia.");
      const roster = data.students[courseId] ??= [];
      const existing = new Set(roster.map((student) => normalizeNim(student.nim)));
      for (const [nim, student] of incoming) {
        if (existing.has(nim)) continue;
        roster.push({ ...student, id: uid() });
        added++;
      }
    });
    return added;
  }

  const { db } = firebase;
  const course = doc(db, "courses", courseId);
  const roster = collection(course, "students");
  // Older entries use auto-generated document IDs. Match those records by their NIM.
  const existing = await getDocsFromServer(roster);
  for (const entry of existing.docs) incoming.delete(normalizeNim(entry.data().nim ?? ""));
  if (!incoming.size) return 0;

  const candidates = Array.from(incoming, ([nim, student]) => ({
    ref: doc(roster, `nim-${nim}`),
    student,
  }));
  return runTransaction(db, async (transaction) => {
    const courseSnapshot = await transaction.get(course);
    if (!courseSnapshot.exists() || courseSnapshot.data().archived || courseSnapshot.data().deleting) {
      throw new Error("Kelas tidak tersedia.");
    }
    const snapshots = await Promise.all(candidates.map(({ ref }) => transaction.get(ref)));
    let added = 0;
    for (const [index, { ref, student }] of candidates.entries()) {
      if (snapshots[index].exists()) continue;
      transaction.set(ref, { ...student, createdAt: serverTimestamp() });
      added++;
    }
    return added;
  });
}

type SyncIssue = {
  courseId: string;
  courseName?: string;
  studentId?: string;
  nim?: string;
  name?: string;
  message: string;
};

export type AccountPreparation = {
  prepared: number;
  remaining: number;
  needsLoginCheck?: number;
  invalidNim?: number;
  problem?: "setup-rules" | "rules" | "quota" | "password-policy" | "service";
  issues: SyncIssue[];
};

const preparing = new Map<string, Promise<AccountPreparation>>();

export async function prepareStudentAccounts(courseId: string, checkExisting = false): Promise<AccountPreparation | null> {
  if (!firebase) return null;
  const { auth, db } = firebase;
  const teacherUid = auth.currentUser?.uid;
  const key = `${teacherUid}/${courseId}`;
  const run = async (): Promise<AccountPreparation> => {
    const status: AccountPreparation = { prepared: 0, remaining: 0, issues: [] };
    const addIssue = (student: Student, message: string) => status.issues.push({
      courseId, studentId: student.id, nim: student.nim, name: student.name, message,
    });
    try {
      const roster = await getDocsFromServer(collection(db, "courses", courseId, "students"));
      const students = roster.docs.map((entry) => ({ ...(entry.data() as Omit<Student, "id">), id: entry.id }))
        .filter((student) => {
          if (!checkExisting && student.accountMode === "password" && student.accountUid) return false;
          if (typeof student.nim === "string" && validNim(normalizeNim(student.nim))) return true;
          if (checkExisting) {
            status.invalidNim = (status.invalidNim ?? 0) + 1;
            addIssue(student, "Dilewati karena NIM kosong atau formatnya tidak valid.");
          }
          return false;
        });
      status.remaining = students.length;
      const markUnattempted = (from: number, reason: string) => {
        for (const student of students.slice(from)) addIssue(student, `Belum dicoba. ${reason}`);
      };
      for (const [index, student] of students.entries()) {
        if (!teacherUid || auth.currentUser?.uid !== teacherUid) {
          status.problem = "service";
          markUnattempted(index, "Sesi Teacher berubah atau berakhir.");
          break;
        }
        try {
          const outcome = await provisionStudent(courseId, student, checkExisting);
          if (outcome.changed) status.prepared++;
          if (outcome.needsLoginCheck) {
            status.needsLoginCheck = (status.needsLoginCheck ?? 0) + 1;
            addIssue(student, "Pendaftaran tertaut. Firebase menolak password awal. Gunakan Periksa login.");
          }
          status.remaining--;
        } catch (error) {
          const code = error instanceof FirebaseError ? error.code : "";
          if (error instanceof AccountError && !(error instanceof StudentSetupPermissionError)) {
            addIssue(student, error.message);
            continue;
          }
          if (code === "auth/user-disabled" || code === "auth/user-not-found") {
            addIssue(student, code === "auth/user-disabled" ? "Akun dinonaktifkan di Firebase Authentication."
              : "Akun tidak ditemukan di Firebase Authentication.");
            continue;
          }
          if (error instanceof StudentSetupPermissionError) status.problem = "setup-rules";
          else if (code === "permission-denied") status.problem = "rules";
          else if (["auth/too-many-requests", "auth/quota-exceeded", "auth/too-many-attempts-try-later"].includes(code)) status.problem = "quota";
          else if (["auth/weak-password", "auth/password-does-not-meet-requirements"].includes(code)) status.problem = "password-policy";
          else status.problem = "service";
          addIssue(student, code ? `Gagal diproses (${code}). ${syncProblemMessage(status.problem)}`
            : syncProblemMessage(status.problem));
          markUnattempted(index + 1, "Sinkronisasi kelas berhenti setelah kegagalan sebelumnya.");
          break;
        }
      }
    } catch (error) {
      status.problem = error instanceof FirebaseError && error.code === "permission-denied" ? "rules" : "service";
      status.issues.push({ courseId, message: `Daftar mahasiswa gagal dimuat. ${syncProblemMessage(status.problem)}` });
    }
    return status;
  };
  // Queue overlapping requests for this class so a later import also picks up its new rows.
  const task = (preparing.get(key) ?? Promise.resolve()).then(run);
  preparing.set(key, task);
  try {
    return await task;
  } finally {
    if (preparing.get(key) === task) preparing.delete(key);
  }
}

export async function prepareTeacherStudentAccounts(courseIds: string[]) {
  if (!firebase) return null;
  const { auth } = firebase;
  const uid = auth.currentUser?.uid;
  const total: AccountPreparation = { prepared: 0, remaining: 0, issues: [] };
  for (const courseId of new Set(courseIds)) {
    if (!uid || auth.currentUser?.uid !== uid) {
      total.problem ??= "service";
      total.issues.push({ courseId, message: "Mata kuliah belum diproses karena sesi Teacher berubah atau berakhir." });
      continue;
    }
    const status = await prepareStudentAccounts(courseId, true);
    if (!status) continue;
    total.prepared += status.prepared;
    total.remaining += status.remaining;
    total.issues.push(...status.issues);
    if (status.needsLoginCheck) total.needsLoginCheck = (total.needsLoginCheck ?? 0) + status.needsLoginCheck;
    if (status.invalidNim) total.invalidNim = (total.invalidNim ?? 0) + status.invalidNim;
    total.problem ??= status.problem;
  }
  return total;
}

function syncProblemMessage(problem: NonNullable<AccountPreparation["problem"]>) {
  return {
    "setup-rules": "Firestore menolak akses studentSetup. Publikasikan aturan Firestore terbaru.",
    rules: "Firestore menolak akses data kelas atau penautan akun. Periksa akun pemilik kelas dan aturan Firestore.",
    quota: "Firebase membatasi operasi akun. Coba lagi nanti.",
    "password-policy": "Kebijakan Firebase Authentication menolak password awal 123456.",
    service: "Pemeriksaan tidak selesai. Periksa koneksi atau sesi Teacher.",
  }[problem];
}

export function accountPreparationMessage(status: AccountPreparation | null) {
  if (!status) return "";
  const summary = [
    status.prepared ? `${status.prepared} pendaftaran Student diperbarui.` : "",
    status.remaining ? `${status.remaining} pendaftaran belum siap.` : "",
    status.needsLoginCheck ? `${status.needsLoginCheck} pendaftaran perlu pemeriksaan login.` : "",
    status.invalidNim ? `${status.invalidNim} baris dilewati karena NIM kosong atau tidak valid.` : "",
    status.problem ? syncProblemMessage(status.problem) : "",
  ].filter(Boolean).join(" ");
  return summary || "Semua mahasiswa dengan NIM valid sudah tertaut ke mata kuliahnya.";
}

export async function deleteStudent(courseId: string, studentId: string) {
  if (firebase) {
    const { db } = firebase;
    const entry = doc(db, "courses", courseId, "students", studentId);
    return runTransaction(db, async (transaction) => {
      const accountUid = (await transaction.get(entry)).data()?.accountUid;
      transaction.delete(entry);
      if (typeof accountUid === "string" && accountUid) {
        transaction.delete(doc(db, "studentProfiles", accountUid, "classes", courseId));
      }
    });
  }
  updateLocal((data) => {
    if (data.students[courseId]) {
      data.students[courseId] = data.students[courseId].filter((student) => student.id !== studentId);
    }
  });
}

type StudentGrade =
  | { itemId: string; field: "scores" | "absences"; value: number | null }
  | { bonus: number };

export async function saveGrade(courseId: string, studentId: string, grade: StudentGrade) {
  if (firebase) {
    return updateDoc(doc(firebase.db, "courses", courseId, "students", studentId),
      "itemId" in grade ? { [`${grade.field}.${grade.itemId}`]: grade.value } : { bonus: grade.bonus });
  }
  updateLocal((data) => {
    const student = data.students[courseId]?.find((student) => student.id === studentId);
    if (!student) return;
    if ("itemId" in grade) (student[grade.field] ??= {})[grade.itemId] = grade.value;
    else student.bonus = grade.bonus;
  });
}

export async function saveAssessmentMark(courseId: string, studentId: string, itemId: string, note: AssessmentMark | null) {
  if (firebase) {
    return updateDoc(doc(firebase.db, "courses", courseId, "students", studentId),
      new FieldPath("examNotes", itemId), note === null ? deleteField() : note);
  }
  updateLocal((data) => {
    const student = data.students[courseId]?.find((entry) => entry.id === studentId);
    if (!student) throw new Error("Mahasiswa sudah tidak ada di kelas.");
    if (note === null) {
      if (student.examNotes) delete student.examNotes[itemId];
    } else {
      (student.examNotes ??= {})[itemId] = note;
    }
  });
}
