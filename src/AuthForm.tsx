import { useId, useState, type FormEvent, type InputHTMLAttributes } from "react";
import { AccountError, MIN_PASSWORD_LENGTH, registerTeacher, signInByNim, STUDENT_DEFAULT_PASSWORD, type Role } from "./accounts";

type Mode = "login" | "teacher";

export function PasswordField({ label, name, autoComplete, minLength }: {
  label: string;
} & Pick<InputHTMLAttributes<HTMLInputElement>, "name" | "autoComplete" | "minLength">) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const action = visible ? "Sembunyikan" : "Tampilkan";

  return (
    <div className="password-field">
      <label htmlFor={id}>{label}</label>
      <div className="password-control">
        <input id={id} name={name} type={visible ? "text" : "password"} autoComplete={autoComplete}
          minLength={minLength} autoCapitalize="none" spellCheck={false} required />
        <button type="button" className="password-toggle" aria-controls={id} aria-label={`${action} ${label.toLowerCase()}`}
          onClick={() => setVisible(!visible)}>
          <span className={visible ? "password-eye visible" : "password-eye"} aria-hidden="true"><i /></span>
        </button>
      </div>
    </div>
  );
}

export default function AuthForm({ busy, onBusyChange }: { busy: boolean; onBusyChange: (busy: boolean) => void }) {
  const [mode, setMode] = useState<Mode>("login");
  const [role, setRole] = useState<Role>("student");
  const [error, setError] = useState("");

  const changeMode = (next: Mode) => { setError(""); setMode(next); };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value = (key: string) => String(fields.get(key) ?? "");
    const nim = value("nim");
    const password = value("password");
    if (mode !== "login" && password !== value("confirm")) {
      setError("Konfirmasi password baru belum cocok.");
      return;
    }
    onBusyChange(true);
    setError("");
    try {
      if (mode === "teacher") await registerTeacher(nim, password);
      else await signInByNim(role, nim, password);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (error instanceof AccountError) setError(error.message);
      else if (code === "auth/email-already-in-use") setError("NIM Teacher sudah terdaftar. Gunakan menu masuk.");
      else if (code === "auth/too-many-requests") setError("Terlalu banyak percobaan. Coba lagi nanti.");
      else if (mode === "login" && ["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"].includes(code ?? "")) {
        setError("NIM atau password tidak cocok.");
      } else if (code === "permission-denied") {
        setError("Akses Firebase ditolak. Pastikan aturan Firestore terbaru sudah dipublikasikan.");
      } else {
        setError("Permintaan gagal. Periksa koneksi dan coba lagi.");
      }
    } finally {
      onBusyChange(false);
    }
  };

  const titles = { login: "Masuk ke Ruang Grading", teacher: "Registrasi Teacher" };
  const actions = { login: "Masuk", teacher: "Daftar sebagai Teacher" };

  return (
    <div className="login">
      <h1>{titles[mode]}</h1>
      {mode === "login" && <p>Masuk dengan NIM dan password Anda.</p>}
      {mode === "teacher" && <p>Daftar dengan NIM dan buat password pribadi minimal {MIN_PASSWORD_LENGTH} karakter.</p>}
      <form key={mode} className="auth-fields" onSubmit={submit}>
        <fieldset disabled={busy}>
          {mode === "login" && <fieldset className="role-options">
            <legend>Peran</legend>
            <label><input type="radio" name="role" checked={role === "student"} onChange={() => setRole("student")} />Student</label>
            <label><input type="radio" name="role" checked={role === "teacher"} onChange={() => setRole("teacher")} />Teacher</label>
          </fieldset>}
          <label>NIM<input name="nim" autoComplete="username" maxLength={64} required /></label>
          <PasswordField label={mode === "login" ? "Password" : "Password baru"} name="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            minLength={mode === "login" ? undefined : MIN_PASSWORD_LENGTH} />
          {mode === "login" && role === "student" &&
            <p className="password-hint">Password awal Student adalah <strong>{STUDENT_DEFAULT_PASSWORD}</strong>.</p>}
          {mode !== "login" && <PasswordField label="Ulangi password baru" name="confirm" autoComplete="new-password" />}
          <button className="primary">{busy ? "Memproses…" : actions[mode]}</button>
        </fieldset>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row auth-links">
        {mode === "login"
          ? <button className="ghost" disabled={busy} onClick={() => changeMode("teacher")}>Registrasi Teacher</button>
          : <button className="ghost" disabled={busy} onClick={() => changeMode("login")}>Kembali ke halaman masuk</button>}
      </div>
    </div>
  );
}
