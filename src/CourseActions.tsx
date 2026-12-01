import { useEffect, useRef, useState } from "react";
import { FirebaseError } from "firebase/app";
import { archiveCourse, CourseDeletionRulesError, permanentlyDeleteCourse } from "./gradebook";
import type { Course } from "./types";

export default function CourseActions({ course, close, onComplete }: {
  course: Course;
  close: () => void;
  onComplete: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<"options" | "delete">(course.deleting ? "delete" : "options");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { dialog.current?.showModal(); }, []);

  const apply = async (action: "archive" | "delete") => {
    if (busy || (action === "delete" && confirmation.trim() !== "HAPUS")) return;
    setError("");
    setBusy(true);
    try {
      if (action === "archive") {
        await archiveCourse(course.id);
        onComplete(`Kelas “${course.name}” diarsipkan.`);
      } else {
        await permanentlyDeleteCourse(course.id);
        onComplete(`Kelas “${course.name}” dan datanya sudah dihapus.`);
      }
    } catch (error) {
      if (error instanceof CourseDeletionRulesError) {
        setError(error.message);
      } else if (error instanceof FirebaseError && error.code === "permission-denied") {
        setError("Firestore menolak tindakan ini. Gunakan akun pemilik kelas dan pastikan aturan Firestore terbaru sudah dipublikasikan.");
      } else {
        setError("Tindakan belum selesai. Periksa koneksi dan coba lagi.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} className="import-dialog" aria-labelledby="course-actions-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) close(); }}>
      <form onSubmit={(event) => { event.preventDefault(); if (mode === "delete") void apply("delete"); }}>
        <h2 id="course-actions-title">{mode === "delete" ? "Hapus kelas permanen" : "Kelola kelas"}</h2>
        <p><strong>{course.name}</strong></p>
        {mode === "delete" ? <>
          <p>Daftar mahasiswa, nilai, dan keanggotaan di kelas ini akan dihapus. Tindakan ini tidak bisa dibatalkan.</p>
          <div className="import-fields">
            <label>Ketik HAPUS untuk konfirmasi
              <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)}
                disabled={busy} autoComplete="off" required />
            </label>
          </div>
        </> : <p>Pilih tindakan untuk kelas ini.</p>}
        {error && <p role="alert" className="error">{error}</p>}
        <footer className="row">
          <button type="button" disabled={busy} onClick={close}>Batal</button>
          {mode === "options" ? <>
            {!course.archived && <button type="button" disabled={busy} onClick={() => void apply("archive")}>
              {busy ? "Mengarsipkan…" : "Arsipkan"}
            </button>}
            <button type="button" className="danger" disabled={busy}
              onClick={() => { setError(""); setMode("delete"); }}>Hapus permanen</button>
          </> : <button className="danger" disabled={busy || confirmation.trim() !== "HAPUS"}>
            {busy ? "Menghapus…" : course.deleting ? "Lanjutkan hapus" : "Hapus permanen"}
          </button>}
        </footer>
      </form>
    </dialog>
  );
}
