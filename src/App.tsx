import { useEffect, useState } from "react";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import { accountRole } from "./accounts";
import AuthForm from "./AuthForm";
import StudentView from "./StudentView";
import { firebase } from "./firebase";
import { accountPreparationMessage, addCourse, prepareTeacherStudentAccounts, watchCourses } from "./gradebook";
import type { Category, Course, CourseDetails } from "./types";
import { uid } from "./calc";
import CourseView from "./CourseView";
import CourseActions from "./CourseActions";
import ImportRoster from "./ImportRoster";

const defaultCategories = (): Category[] => [
  { id: uid(), name: "Kehadiran", weight: 10, items: [{ id: uid(), name: "Nilai kehadiran", max: 100, calculation: "attendance" }] },
  {
    id: uid(), name: "Quiz, Tugas, Mini Project", weight: 40,
    items: ["Quiz 1", "Quiz 2", "Test 1", "Test 2", "Mini Project"].map((n) => ({ id: uid(), name: n, max: 100 })),
  },
  { id: uid(), name: "UTS", weight: 25, items: [{ id: uid(), name: "UTS", max: 100 }] },
  { id: uid(), name: "UAS", weight: 25, items: [{ id: uid(), name: "UAS", max: 100 }] },
];

export default function App() {
  return firebase ? <FirebaseApp connection={firebase} /> : <Courses ownerId="local" />;
}

function FirebaseApp({ connection }: { connection: NonNullable<typeof firebase> }) {
  const { auth } = connection;
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => onAuthStateChanged(auth, setUser), [auth]);

  if (user === undefined) return <p className="center">Memuat…</p>;

  if (!user || busy)
    return (
      <main className="login-page">
        <div className="login-panel">
          <Brand />
          <AuthForm busy={busy} onBusyChange={setBusy} />
        </div>
        <div className="login-art" aria-hidden="true" />
      </main>
    );

  const role = accountRole(user);
  if (role === "student") return <StudentView key={user.uid} user={user} connection={connection} />;
  if (role === "teacher") return <Courses key={user.uid} ownerId={user.uid} onSignOut={() => signOut(auth)} />;

  return <main className="workspace">
    <Brand />
    <section className="welcome">
      <h1>Masuk dengan NIM</h1>
      <p>Keluar dari sesi lama untuk masuk sebagai Teacher atau Student.</p>
      <button className="primary" onClick={() => signOut(auth)}>Keluar</button>
    </section>
  </main>;
}

function Brand() {
  return <div className="brand"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>Ruang Grading</div>;
}

function Courses({ ownerId, onSignOut }: {
  ownerId: string;
  onSignOut?: () => void;
}) {
  const [courses, setCourses] = useState<Course[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [importResult, setImportResult] = useState<{ courseId: string; text: string }>();
  const [managedId, setManagedId] = useState<string | null>(null);
  const [courseStatus, setCourseStatus] = useState("");
  const [syncStatus, setSyncStatus] = useState("");
  const [syncing, setSyncing] = useState(false);
  useEffect(() => watchCourses(ownerId, setCourses, () => setError("Mata kuliah gagal dimuat dari Firebase.")), [ownerId]);

  const activeCourses = courses.filter(({ archived, deleting }) => !archived && !deleting);
  const inactiveCourses = courses.filter(({ archived, deleting }) => archived || deleting);
  const courseKey = JSON.stringify(activeCourses.map(({ id }) => id).sort());
  const active = activeCourses.find((c) => c.id === activeId);
  const managed = courses.find((c) => c.id === managedId);

  useEffect(() => {
    if (!firebase || courseKey === "[]") return;
    let current = true;
    setSyncing(true);
    setSyncStatus("");
    void prepareTeacherStudentAccounts(JSON.parse(courseKey)).then((result) => {
      if (current) setSyncStatus(accountPreparationMessage(result));
    }).finally(() => { if (current) setSyncing(false); });
    return () => { current = false; };
  }, [courseKey]);

  const syncStudentAccounts = async () => {
    setSyncing(true);
    setSyncStatus("");
    try {
      const names = new Map(activeCourses.map(({ id, name }) => [id, name]));
      const result = await prepareTeacherStudentAccounts([...names.keys()]);
      setSyncStatus(accountPreparationMessage(result));
      return result && {
        ...result,
        issues: result.issues.map((issue) => ({ ...issue, courseName: names.get(issue.courseId) })),
      };
    } finally {
      setSyncing(false);
    }
  };

  const createCourse = async () => {
    if (!name.trim()) return;
    setError("");
    try {
      const id = await addCourse({ name: name.trim(), ownerId, categories: defaultCategories() });
      setName("");
      setActiveId(id);
    } catch {
      setError("Mata kuliah gagal disimpan. Coba lagi.");
    }
  };

  return (
    <div className="layout">
      <aside>
        <Brand />
        <nav aria-label="Mata kuliah">
          <h2>Mata kuliah</h2>
          {activeCourses.map((c) => (
            <div key={c.id} className={"course" + (c.id === activeId ? " on" : "")}>
              <button aria-current={c.id === activeId ? "true" : undefined} onClick={() => setActiveId(c.id)}>{c.name}</button>
              <button className="ghost" aria-label={`Kelola kelas ${c.name}`} onClick={() => setManagedId(c.id)}>⋯</button>
            </div>
          ))}
          {inactiveCourses.length > 0 && <details className="course-archive">
            <summary>Arsip kelas</summary>
            {inactiveCourses.map((c) => (
              <div className="course" key={c.id}>
                <button onClick={() => setManagedId(c.id)}>
                  {c.name}{c.deleting && <small>Penghapusan belum selesai</small>}
                </button>
              </div>
            ))}
          </details>}
        </nav>
        <form className="add" onSubmit={(event) => { event.preventDefault(); void createCourse(); }}>
          <label htmlFor="course-name">Nama mata kuliah</label>
          <input id="course-name" value={name} placeholder="Contoh: Statistika" onChange={(e) => setName(e.target.value)} />
          <button className="primary" disabled={!name.trim()}><span aria-hidden="true">＋</span> Tambah mata kuliah</button>
        </form>
        <button className="import-sidebar" onClick={() => setImportOpen(true)}>Impor mahasiswa dari Excel</button>
        <div className="sidebar-footer">
          <p className="connection">{firebase ? "Penyimpanan Firebase" : "Penyimpanan browser"}</p>
          {onSignOut && <button className="ghost signout" onClick={onSignOut}>Keluar</button>}
        </div>
      </aside>
      <main className="workspace">
        {error && <p className="error" role="alert">{error}</p>}
        {courseStatus && <p className="total ok import-result" role="status">{courseStatus}</p>}
        {(syncing || syncStatus) && <p className="sync-notice" role="status">
          {syncing ? "Menyinkronkan pendaftaran Student di semua mata kuliah…" : syncStatus}</p>}
        {importResult?.courseId === active?.id && importResult && <p className="total ok import-result" role="status">{importResult.text}</p>}
        {active ? <CourseView key={active.id} course={active} onImport={() => setImportOpen(true)}
          syncStudentAccounts={syncStudentAccounts} syncingAccounts={syncing} /> : (
          <section className="welcome">
            <div className="empty-icon" aria-hidden="true"><i /><i /><i /></div>
            <h1>{activeCourses.length ? "Pilih mata kuliah" : "Mulai penilaian"}</h1>
            <p>{activeCourses.length ? "Buka mata kuliah dari daftar untuk mengelola skema dan nilai mahasiswa."
              : "Buat mata kuliah untuk mengatur bobot penilaian dan menghitung nilai akhir mahasiswa."}</p>
            {!activeCourses.length && <div className="row welcome-actions">
              <button className="primary" onClick={() => document.getElementById("course-name")?.focus()}>Buat mata kuliah</button>
              <button onClick={() => setImportOpen(true)}>Impor dari Excel</button>
            </div>}
          </section>
        )}
      </main>
      {managed && <CourseActions key={managed.id} course={managed} close={() => setManagedId(null)}
        onComplete={(message) => {
          if (activeId === managed.id) setActiveId(null);
          setCourseStatus(message);
          setManagedId(null);
        }} />}
      {importOpen && <ImportRoster courses={activeCourses} activeId={active?.id} close={() => setImportOpen(false)}
        createCourse={(name: string, details: CourseDetails) => addCourse({ name, ownerId, details, categories: defaultCategories() })}
        onImported={(courseId, added, skipped, accounts) => {
          setActiveId(courseId);
          setImportResult({ courseId, text: [`${added} mahasiswa ditambahkan.`,
            skipped ? `${skipped} NIM ganda dilewati.` : "", accounts].filter(Boolean).join(" ") });
          setImportOpen(false);
        }} />}
    </div>
  );
}
