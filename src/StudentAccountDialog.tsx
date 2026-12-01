import { useEffect, useRef, useState } from "react";
import { AccountError, resetStudentPasswords, STUDENT_DEFAULT_PASSWORD, verifyStudentLogin,
  type StudentPasswordReset, type StudentPasswordResetResult } from "./accounts";
import { accountPreparationMessage, type AccountPreparation } from "./gradebook";
import type { Student } from "./types";

const resetFailure: Record<StudentPasswordResetResult["failures"][number]["reason"], string> = {
  unlinked: "Akun belum tertaut",
  ownership: "Akun dikelola Teacher lain atau data tautan tidak cocok",
  disabled: "Akun dinonaktifkan di Firebase",
  busy: "Reset akun sedang berjalan",
  missing: "Akun tidak ditemukan di Firebase Authentication",
  service: "Firebase gagal mereset akun. Coba lagi untuk NIM ini",
};

export default function StudentAccountDialog({ courseId, students, syncStudentAccounts, syncingAccounts, close }: {
  courseId: string;
  students: Student[];
  syncStudentAccounts: () => Promise<AccountPreparation | null>;
  syncingAccounts: boolean;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState<string>();
  const [confirmReset, setConfirmReset] = useState<StudentPasswordReset>();
  const [resetResult, setResetResult] = useState<StudentPasswordResetResult>();
  const [resetting, setResetting] = useState(false);
  const [loginStatus, setLoginStatus] = useState<{ message: string; error: boolean }>();
  const [syncResult, setSyncResult] = useState<AccountPreparation | null>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);

  const prepare = async () => {
    setSaving(true);
    setSyncResult(null);
    try {
      setSyncResult(await syncStudentAccounts());
    } finally {
      setSaving(false);
    }
  };

  const check = async (studentId: string) => {
    setChecking(studentId);
    setLoginStatus(undefined);
    try {
      setLoginStatus({ message: await verifyStudentLogin(courseId, studentId), error: false });
    } catch (error) {
      const code = (error as { code?: string }).code;
      const message = error instanceof AccountError ? error.message :
        code === "permission-denied" ? "Firestore menolak pemeriksaan akun. Pastikan aturan terbaru sudah dipublikasikan." :
        code === "auth/user-disabled" ? "Akun ini dinonaktifkan di Firebase Authentication." :
        code === "auth/too-many-requests" ? "Firebase membatasi percobaan login. Coba lagi nanti." :
        "Pemeriksaan login gagal. Periksa koneksi dan pengaturan Firebase Authentication.";
      setLoginStatus({ message, error: true });
    } finally {
      setChecking(undefined);
    }
  };
  const reset = async () => {
    if (!confirmReset) return;
    setResetting(true);
    setLoginStatus(undefined);
    setResetResult(undefined);
    try {
      setResetResult(await resetStudentPasswords(confirmReset));
      setConfirmReset(undefined);
    } catch (error) {
      const code = (error as { code?: string }).code;
      const functionMessage = error instanceof Error ? error.message : "";
      const message = functionMessage.startsWith("Layanan reset lokal ") ? functionMessage
        : code === "functions/permission-denied" ? "Akun Teacher tidak berwenang mereset akun ini."
        : code === "functions/unauthenticated" ? "Sesi Teacher berakhir. Masuk kembali untuk mereset password."
        : code === "functions/not-found" && functionMessage.includes("Mahasiswa sudah tidak ada")
          ? "Mahasiswa sudah tidak ada di kelas ini."
        : code === "functions/not-found" || code === "functions/internal" || code === "functions/unavailable"
          ? "Aplikasi tidak mendapat jawaban dari layanan reset Firebase. Pastikan fungsi resetStudentPasswords sudah di-deploy dan koneksi aktif."
        : "Status perubahan password belum terverifikasi. Periksa login NIM terkait sebelum mencoba lagi.";
      setLoginStatus({ message, error: true });
    } finally {
      setResetting(false);
    }
  };
  const busy = saving || syncingAccounts || Boolean(checking) || resetting;
  const targetNim = confirmReset?.mode === "single"
    ? students.find(({ id }) => id === confirmReset.studentId)?.nim : undefined;

  return <dialog ref={dialog} className="import-dialog" aria-labelledby="student-account-title"
    onCancel={(event) => { event.preventDefault(); if (!saving && !resetting) close(); }}>
    <form onSubmit={(event) => { event.preventDefault(); void prepare(); }}>
      <h2 id="student-account-title">Akun Student</h2>
      <p>Student masuk dengan NIM dan password awal <strong>{STUDENT_DEFAULT_PASSWORD}</strong>, lalu membuat password pribadi dari akunnya.</p>
      <p className="muted">Periksa login menguji password awal. Pilih Reset password untuk mengganti password akun ke {STUDENT_DEFAULT_PASSWORD}.</p>
      {loginStatus && <p role={loginStatus.error ? "alert" : "status"} className={loginStatus.error ? "error" : "total ok"}>
        {loginStatus.message}
      </p>}
      <div className="scroll roster-table" tabIndex={0} aria-label="Daftar akun Student">
        <table>
          <thead><tr><th>Nama mahasiswa</th><th>NIM</th><th>Status akun</th><th>Login</th></tr></thead>
          <tbody>{students.map((student) => (
            <tr key={student.id}>
              <td>{student.name}</td>
              <td>{student.nim}</td>
              <td>{student.accountMode === "password" && student.accountUid ? "Tertaut" : "Belum tertaut"}</td>
              <td><div className="row">
                <button type="button" disabled={busy || Boolean(confirmReset)} aria-label={`Periksa login NIM ${student.nim}`}
                  onClick={() => void check(student.id)}>{checking === student.id ? "Memeriksa…" : "Periksa login"}</button>
                <button type="button" disabled={busy || Boolean(confirmReset) || !student.accountUid}
                  aria-label={`Reset password NIM ${student.nim}`}
                  onClick={() => setConfirmReset({ mode: "single", courseId, studentId: student.id })}>Reset password</button>
              </div></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {syncResult && <p role="status">{accountPreparationMessage(syncResult)} Untuk memastikan password saat ini,
        gunakan <strong>Periksa login</strong> pada NIM yang dituju.</p>}
      {syncResult && syncResult.issues.length > 0 && <details open>
        <summary>Rincian sinkronisasi ({syncResult.issues.length})</summary>
        <div className="scroll roster-table" tabIndex={0} aria-label="Rincian sinkronisasi Student">
          <table>
            <thead><tr><th>Mata kuliah</th><th>Mahasiswa</th><th>NIM</th><th>Hasil</th></tr></thead>
            <tbody>{syncResult.issues.map((issue) => (
              <tr key={`${issue.courseId}/${issue.studentId ?? ""}`}>
                <td>{issue.courseName ?? issue.courseId}</td>
                <td>{issue.name || "—"}</td>
                <td>{issue.nim || "—"}</td>
                <td>{issue.message}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </details>}
      {resetResult && <div role="status">
        <p>{resetResult.reset ? `${resetResult.reset} akun berhasil direset ke ${STUDENT_DEFAULT_PASSWORD}.`
          : "Tidak ada akun yang berhasil direset."}</p>
        {resetResult.failures.length > 0 && <details open>
          <summary>{resetResult.failures.length} akun dilewati atau gagal</summary>
          <ul>{resetResult.failures.map(({ nim, reason }, index) =>
            <li key={`${nim}-${index}`}>{nim} — {resetFailure[reason]}</li>)}</ul>
        </details>}
      </div>}
      {confirmReset && <div className="total warn">
        <p>{confirmReset.mode === "all" ? "Reset password Student yang Anda kelola di semua mata kuliah aktif?"
          : `Reset password Student dengan NIM ${targetNim}?`}</p>
        <p>Password saat ini akan diganti ke <strong>{STUDENT_DEFAULT_PASSWORD}</strong>. Student harus membuat
          password pribadi lagi saat masuk.</p>
        <div className="row">
          <button type="button" disabled={resetting} onClick={() => setConfirmReset(undefined)}>Batal</button>
          <button type="button" className="danger" disabled={busy} onClick={() => void reset()}>
            {resetting ? "Mereset…" : "Ya, reset password"}
          </button>
        </div>
      </div>}
      <footer className="row">
        <button type="button" disabled={saving || resetting} onClick={close}>Tutup</button>
        <button type="button" disabled={busy || Boolean(confirmReset)}
          onClick={() => setConfirmReset({ mode: "all" })}>Reset semua password</button>
        <button className="primary" disabled={busy || Boolean(confirmReset)}>
          {saving || syncingAccounts ? "Menyinkronkan…" : "Sinkronkan semua mata kuliah"}
        </button>
      </footer>
    </form>
  </dialog>;
}
