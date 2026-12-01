import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { signOut, type User } from "firebase/auth";
import { collection, doc, onSnapshot, setDoc } from "firebase/firestore";
import { assessmentLabel, readAssessmentMark } from "./assessment";
import { AccountError, changeStudentPassword, connectStudentClasses, MIN_PASSWORD_LENGTH, type Enrollment } from "./accounts";
import { PasswordField } from "./AuthForm";
import { attendanceLabel, categoryLabel, finalGrade } from "./calc";
import type { firebase } from "./firebase";
import type { Course, Student } from "./types";

export default function StudentView({ user, connection }: { user: User; connection: NonNullable<typeof firebase> }) {
  const { db, auth } = connection;
  const [classes, setClasses] = useState<Enrollment[]>();
  const [sources, setSources] = useState<string[]>([]);
  const [linkedClasses, setLinkedClasses] = useState<Record<string, Enrollment[]>>({});
  const [nim, setNim] = useState("");
  const [firstLogin, setFirstLogin] = useState<boolean>();
  const [connectOpen, setConnectOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();

  useEffect(() => onSnapshot(doc(db, "studentProfiles", user.uid), (snapshot) => {
    setFirstLogin(snapshot.data()?.firstLogin === true);
    setNim(snapshot.data()?.nim ?? "");
  }, () => setFeedback({ text: "Akun Student gagal dimuat.", error: true })), [db, user.uid]);

  useEffect(() => {
    if (firstLogin !== false) return;
    return onSnapshot(collection(db, "studentProfiles", user.uid, "classes"), (snapshot) => {
      setClasses(snapshot.docs.map((entry) => ({ courseId: entry.id, studentId: entry.data().studentId })));
    }, () => setFeedback({ text: "Daftar kelas gagal dimuat.", error: true }));
  }, [db, firstLogin, user.uid]);

  useEffect(() => {
    if (firstLogin !== false) return;
    return onSnapshot(collection(db, "studentConnections", user.uid, "sources"), (snapshot) => {
      setSources(snapshot.docs.map((entry) => entry.id));
    }, () => setFeedback({ text: "Kelas dari akun lain gagal dimuat. Pastikan aturan Firestore terbaru sudah diterbitkan.", error: true }));
  }, [db, firstLogin, user.uid]);

  useEffect(() => {
    if (firstLogin !== false || !classes) return;
    let active = true;
    const direct = new Set(classes.map((entry) => entry.courseId));
    const subscriptions = sources.map((sourceUid) =>
      onSnapshot(collection(db, "studentProfiles", sourceUid, "classes"), (snapshot) => {
        void Promise.all(snapshot.docs.filter((entry) => !direct.has(entry.id)).map(async (entry) => {
          const studentId = entry.data().studentId;
          await setDoc(doc(db, "studentProfiles", user.uid, "linkedClasses", entry.id), { sourceUid, studentId });
          return { courseId: entry.id, studentId };
        })).then((entries) => {
          if (active) setLinkedClasses((current) => ({ ...current, [sourceUid]: entries }));
        }).catch(() => {
          if (active) setFeedback({ text: "Sebagian kelas tertaut gagal dimuat. Muat ulang halaman untuk mencoba lagi.", error: true });
        });
      }, () => {
        if (active) setFeedback({ text: "Kelas dari akun terkait gagal dimuat.", error: true });
      })
    );
    return () => { active = false; subscriptions.forEach((unsubscribe) => unsubscribe()); };
  }, [db, classes, firstLogin, sources, user.uid]);

  const allClasses = [...new Map([
    ...sources.flatMap((source) => linkedClasses[source] ?? []),
    ...(classes ?? []),
  ].map((entry) => [entry.courseId, entry])).values()];

  return (
    <main className="workspace student-workspace">
      <header className="student-header grade-heading">
        <h1>Nilai saya</h1>
        <div className="row">
          {firstLogin === false && nim && <button onClick={() => setConnectOpen(true)}>Gabungkan kelas</button>}
          <button disabled={firstLogin === undefined} onClick={() => setPasswordOpen(true)}>Ubah password</button>
          <button onClick={() => signOut(auth)}>Keluar</button>
        </div>
      </header>
      {feedback && <p className={feedback.error ? "error" : "total ok"} role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
      {firstLogin === undefined ? <p className="muted">Memuat akun…</p>
        : firstLogin ? <p className="total warn">Buat password pribadi melalui Ubah password untuk membuka nilai.</p>
        : !classes ? <p className="muted">Memuat mata kuliah…</p>
        : allClasses.length ? <section aria-labelledby="student-courses-title">
          <h2 id="student-courses-title">Mata kuliah terdaftar ({allClasses.length})</h2>
          <div className="student-courses">{allClasses.map((enrollment) => (
            <StudentClass key={enrollment.courseId} db={db} enrollment={enrollment} />
          ))}</div>
        </section> : <p className="muted">Belum ada kelas di akun Anda.</p>}
      {passwordOpen && <ChangePasswordDialog user={user} close={() => setPasswordOpen(false)}
        onSaved={() => { setPasswordOpen(false); setFeedback({ text: "Password berhasil diubah." }); }} />}
      {connectOpen && <ConnectClassesDialog user={user} nim={nim} close={() => setConnectOpen(false)}
        onSaved={() => { setConnectOpen(false); setFeedback({ text: "Kelas dari akun Student lain sudah ditautkan." }); }} />}
    </main>
  );
}

function ConnectClassesDialog({ user, nim, close, onSaved }: { user: User; nim: string; close: () => void; onSaved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password") ?? "");
    setSaving(true);
    setError("");
    try {
      await connectStudentClasses(user, nim, password);
      onSaved();
    } catch (error) {
      setError(error instanceof AccountError ? error.message : "Kelas gagal ditautkan. Periksa koneksi dan aturan Firestore.");
    } finally {
      setSaving(false);
    }
  };
  return <dialog ref={dialog} className="import-dialog" aria-labelledby="connect-classes-title"
    onCancel={(event) => { event.preventDefault(); if (!saving) close(); }}>
    <form className="auth-fields" onSubmit={submit}>
      <h2 id="connect-classes-title">Gabungkan kelas</h2>
      <p>Gunakan satu kali password akun Student lain yang terdaftar dengan NIM Anda.</p>
      <fieldset disabled={saving}>
        <PasswordField label="Password akun Student lain" name="password" autoComplete="off" />
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
      <footer className="row">
        <button type="button" disabled={saving} onClick={close}>Batal</button>
        <button className="primary" disabled={saving}>{saving ? "Menautkan…" : "Tautkan kelas"}</button>
      </footer>
    </form>
  </dialog>;
}

function ChangePasswordDialog({ user, close, onSaved }: { user: User; close: () => void; onSaved: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const current = String(fields.get("current") ?? "");
    const password = String(fields.get("password") ?? "");
    if (password !== fields.get("confirm")) {
      setError("Konfirmasi password baru belum cocok.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await changeStudentPassword(user, current, password);
      onSaved();
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (error instanceof AccountError) setError(error.message);
      else if (code === "auth/wrong-password" || code === "auth/invalid-credential") setError("Password saat ini tidak cocok.");
      else if (code === "auth/too-many-requests") setError("Terlalu banyak percobaan. Coba lagi nanti.");
      else setError("Password gagal diubah. Periksa koneksi dan coba lagi.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog ref={dialog} className="import-dialog" aria-labelledby="change-password-title"
      onCancel={(event) => { event.preventDefault(); if (!saving) close(); }}>
      <form className="auth-fields" onSubmit={submit}>
        <h2 id="change-password-title">Ubah password</h2>
        <fieldset disabled={saving}>
          <PasswordField label="Password saat ini" name="current" autoComplete="current-password" />
          <PasswordField label="Password baru" name="password" autoComplete="new-password" minLength={MIN_PASSWORD_LENGTH} />
          <PasswordField label="Ulangi password baru" name="confirm" autoComplete="new-password" />
        </fieldset>
        {error && <p className="error" role="alert">{error}</p>}
        <footer className="row">
          <button type="button" disabled={saving} onClick={close}>Batal</button>
          <button className="primary" disabled={saving}>{saving ? "Menyimpan…" : "Simpan password"}</button>
        </footer>
      </form>
    </dialog>
  );
}

function StudentClass({ db, enrollment }: { db: NonNullable<typeof firebase>["db"]; enrollment: Enrollment }) {
  const { courseId, studentId } = enrollment;
  const headingId = useId();
  const gradeId = `${headingId}-grade`;
  const [course, setCourse] = useState<Course>();
  const [student, setStudent] = useState<Student>();
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const courseRef = doc(db, "courses", courseId);
    const courseSnapshot = onSnapshot(courseRef, (entry) => setCourse(entry.data() as Course), () => setUnavailable(true));
    const gradeSnapshot = onSnapshot(doc(courseRef, "students", studentId), (entry) =>
      setStudent(entry.data() as Student), () => setUnavailable(true));
    return () => { courseSnapshot(); gradeSnapshot(); };
  }, [db, courseId, studentId]);

  if (unavailable) return <p className="muted">Salah satu kelas sudah tidak tersedia.</p>;
  if (!course || !student) return <p className="muted">Memuat nilai…</p>;
  const { score, letter } = finalGrade(course.categories, student);
  const hasMark = course.categories.some((category) => category.items.some((item) =>
    item.calculation !== "attendance" && readAssessmentMark(student.examNotes?.[item.id])));
  return (
    <details className="grade-panel student-class" data-grade={letter}>
      <summary className="student-class-summary" aria-labelledby={`${headingId} ${gradeId}`}>
        <h3 className="grade-heading">
          <span id={headingId}>{course.name}
            {hasMark && <span className="exam-flag exam-course-flag">Penanda nilai</span>}
          </span>
          <strong className="student-final" id={gradeId}>
            <small>{score === null ? "Status akhir" : "Nilai akhir"}</small>
            <span className="student-grade-letter">{letter}</span>
            {score !== null && <small>{score}/100</small>}
          </strong>
        </h3>
        {course.categories.map((category) => (
          <span className="student-score-line" key={category.id}>
            <span>{category.name} ({category.weight}%)</span>
            <span>{categoryLabel(category, student)}</span>
          </span>
        ))}
        {student.bonus > 0 && <span className="student-score-line"><span>Bonus</span><span>{student.bonus}</span></span>}
        <span className="student-detail-toggle"><span className="student-detail-show">Lihat rincian nilai</span>
          <span className="student-detail-hide">Tutup rincian nilai</span></span>
      </summary>
      <div className="student-detail">
        {!course.categories.some((category) => category.items.length > 0) &&
          <p className="muted">Belum ada komponen penilaian.</p>}
        {course.categories.map((category) => (
          category.items.length > 0 && <section key={category.id}>
            <h4>{category.name}</h4>
            <dl>
              {category.items.map((item) => {
                const attendance = item.calculation === "attendance";
                const value = attendance ? student.absences?.[item.id] : student.scores?.[item.id];
                const mark = attendance ? undefined : readAssessmentMark(student.examNotes?.[item.id]);
                return <div className={`student-score-line${mark ? " exam-score-note" : ""}`} key={item.id} data-assessment={mark?.status}>
                  <dt>{item.name}{mark?.note && <span className="exam-detail-text">{mark.note}</span>}</dt>
                  <dd>
                    {mark && <strong className="exam-flag">{assessmentLabel(mark)}</strong>}
                    {value == null && <strong className="student-score-pending">Belum diisi</strong>}
                    {attendance
                      ? <span>{value == null ? "Dihitung 0 absen" : `${value} absen`} · {attendanceLabel(value)}</span>
                      : <span>{value == null ? `Maks. ${item.max}` : `${value}/${item.max}`}</span>}
                  </dd>
                </div>;
              })}
            </dl>
          </section>
        ))}
      </div>
    </details>
  );
}
