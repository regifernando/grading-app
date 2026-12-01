import { useEffect, useRef, useState } from "react";
import { accountPreparationMessage, importStudents } from "./gradebook";
import { firebase } from "./firebase";
import { readRoster, RosterError, type Roster } from "./roster";
import type { Course, CourseDetails } from "./types";

export default function ImportRoster({ courses, activeId, createCourse, onImported, close }: {
  courses: Course[];
  activeId?: string;
  createCourse: (name: string, details: CourseDetails) => Promise<string>;
  onImported: (courseId: string, added: number, skipped: number, accounts: string) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState(activeId ?? "");
  const [courseName, setCourseName] = useState("");
  const [createdCourse, setCreatedCourse] = useState("");
  const [roster, setRoster] = useState<Roster>();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);

  const selectFile = async (file?: File) => {
    if (!file) return;
    setLoading(true);
    setRoster(undefined);
    setError("");
    try {
      const preview = await readRoster(file);
      setRoster(preview);
      setCourseName(preview.courseName);
    } catch (error) {
      setError(error instanceof RosterError ? error.message : "File Excel gagal dibaca. Periksa file dan coba lagi.");
    } finally {
      setLoading(false);
    }
  };

  const save = async () => {
    if (!roster?.students.length) return;
    setSaving(true);
    setError("");
    let courseId = createdCourse || target;
    try {
      if (!courseId) {
        courseId = await createCourse(courseName.trim(), roster.details);
        setCreatedCourse(courseId);
      }
      const { added, accounts } = await importStudents(courseId, roster.students);
      onImported(courseId, added, roster.duplicates + roster.students.length - added, accountPreparationMessage(accounts));
    } catch {
      setError(courseId && !target
        ? "Kelas sudah dibuat, tetapi daftar mahasiswa gagal disimpan. Coba simpan lagi."
        : "Impor gagal disimpan. Periksa koneksi dan coba lagi.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog ref={dialog} className="import-dialog" aria-labelledby="import-title"
      onCancel={(event) => { event.preventDefault(); if (!saving) close(); }}>
      <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <header className="grade-heading">
          <h2 id="import-title">Impor mahasiswa dari Excel</h2>
          <button type="button" className="ghost" aria-label="Tutup" disabled={saving} onClick={close}>×</button>
        </header>
        <div className="import-fields">
          <label>File Excel (.xlsx)
            <input type="file" accept=".xlsx" disabled={loading || saving || !!createdCourse}
              onChange={(event) => { void selectFile(event.currentTarget.files?.[0]); }} />
          </label>
          <label>Kelas tujuan
            <select value={target} disabled={saving || !!createdCourse} onChange={(event) => setTarget(event.target.value)}>
              <option value="">Buat kelas baru</option>
              {courses.map((course) => <option key={course.id} value={course.id}>{course.name}</option>)}
            </select>
          </label>
          {!target && <label>Nama kelas
            <input value={courseName} disabled={saving || !!createdCourse} required
              onChange={(event) => setCourseName(event.target.value)} />
          </label>}
        </div>
        {loading && <p role="status">Membaca file Excel…</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {roster && (
          <section aria-label="Pratinjau impor" className="roster-preview">
            {roster.courseName && <p className="muted">Kelas di file: {roster.courseName}</p>}
            <p><strong>{roster.students.length} mahasiswa siap diperiksa</strong>
              {roster.duplicates > 0 && ` · ${roster.duplicates} NIM ganda di file akan dilewati`}</p>
            {roster.invalidRows.length > 0 && (
              <p className="total warn">Nama atau NIM tidak valid di baris {roster.invalidRows.slice(0, 10).join(", ")}
                {roster.invalidRows.length > 10 && ` dan ${roster.invalidRows.length - 10} baris lain`}. Baris tersebut akan dilewati.</p>
            )}
            {roster.students.length > 0 && <div className="scroll roster-table" tabIndex={0} aria-label="Data mahasiswa">
              <table>
                <thead><tr><th>Nama mahasiswa</th><th>NIM</th><th>No. registrasi</th></tr></thead>
                <tbody>{roster.students.map((student) => (
                  <tr key={student.nim}><td>{student.name}</td><td>{student.nim}</td><td>{student.registrationNumber ?? "—"}</td></tr>
                ))}</tbody>
              </table>
            </div>}
          </section>
        )}
        <footer className="row">
          <button type="button" disabled={saving} onClick={close}>Batal</button>
          <button className="primary" disabled={loading || saving || !roster?.students.length || (!target && !courseName.trim())}>
            {saving ? (firebase ? "Menyimpan dan menyiapkan akun…" : "Menyimpan…")
              : target ? "Impor ke kelas" : createdCourse ? "Coba simpan lagi" : "Buat kelas dan impor"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
