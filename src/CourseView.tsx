import { useEffect, useMemo, useState } from "react";
import { assessmentLabel, readAssessmentMark } from "./assessment";
import { accountPreparationMessage, addStudent, deleteStudent, saveCategories, saveGrade, watchStudents,
  type AccountPreparation } from "./gradebook";
import type { Category, Course, Item, Student } from "./types";
import { ATTENDANCE_LIMIT, ATTENDANCE_MAX, attendanceLabel, attendanceOnly, categoryGrade, categoryLabel, categoryMaximum, finalGrade, totalWeight, uid } from "./calc";
import { firebase } from "./firebase";
import StudentAccountDialog from "./StudentAccountDialog";
import GroupsView from "./GroupsView";
import AssessmentMarkDialog from "./AssessmentMarkDialog";
import { validNim } from "./roster";

type CourseViewProps = {
  course: Course;
  onImport: () => void;
  syncStudentAccounts: () => Promise<AccountPreparation | null>;
  syncingAccounts: boolean;
};

export default function CourseView({ course, onImport, syncStudentAccounts, syncingAccounts }: CourseViewProps) {
  const [tab, setTab] = useState<"nilai" | "kategori" | "kelompok">("nilai");
  const details = course.details;
  const courseInfo = [details?.credits, details?.schedule, details?.teacher].filter(Boolean);
  return (
    <>
      <header className="head">
        <h1>{course.name}</h1>
        {courseInfo.length > 0 && <p className="muted course-info">{courseInfo.join(" · ")}</p>}
        <div className="tabs" role="tablist">
          <button role="tab" aria-selected={tab === "nilai"} onClick={() => setTab("nilai")}>Nilai mahasiswa</button>
          <button role="tab" aria-selected={tab === "kategori"} onClick={() => setTab("kategori")}>Kategori & bobot</button>
          <button role="tab" aria-selected={tab === "kelompok"} onClick={() => setTab("kelompok")}>Kelompok</button>
        </div>
      </header>
      {tab === "nilai" ? <Gradebook course={course} onImport={onImport}
        syncStudentAccounts={syncStudentAccounts} syncingAccounts={syncingAccounts} />
        : tab === "kategori" ? <Categories course={course} /> : <GroupsView course={course} />}
    </>
  );
}

/* ---------- Kategori & bobot ---------- */
function Categories({ course }: { course: Course }) {
  const [cats, setCats] = useState<Category[]>(course.categories);
  const [saved, setSaved] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const total = totalWeight(cats);

  const change = (next: Category[]) => { setCats(next); setSaved(false); };
  const patch = (id: string, p: Partial<Category>) => change(cats.map((c) => (c.id === id ? { ...c, ...p } : c)));
  const patchItem = (category: Category, id: string, changes: Partial<Item>) =>
    patch(category.id, { items: category.items.map((item) => item.id === id ? { ...item, ...changes } : item) });
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await saveCategories(course.id, cats);
      setSaved(true);
    } catch {
      setError("Kategori dan bobot gagal disimpan. Coba lagi.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="categories" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      {error && <p className="error" role="alert">{error}</p>}
      <p className={"total" + (total === 100 ? " ok" : " warn")}>
        Total bobot: <strong>{total}%</strong>
        {total !== 100 && " — idealnya 100%. Jika tidak, nilai akhir dinormalisasi terhadap total bobot."}
      </p>
      {cats.map((c) => (
        <fieldset key={c.id} className="cat" disabled={saving}>
          <div className="row">
            <input aria-label="Nama kategori" value={c.name} onChange={(e) => patch(c.id, { name: e.target.value })} />
            <label className="w">Bobot
              <input type="number" min={0} max={100} step="any" value={c.weight}
                onChange={(e) => patch(c.id, { weight: Number(e.target.value) })} />%
            </label>
            <button type="button" className="ghost" onClick={() => change(cats.filter((x) => x.id !== c.id))}>Hapus kategori</button>
          </div>
          <ul>
            {c.items.map((i) => (
              <li key={i.id}>
                <input aria-label="Nama komponen" value={i.name}
                  onChange={(e) => patchItem(c, i.id, { name: e.target.value })} />
                <select aria-label={`Cara hitung ${i.name}`} value={i.calculation ?? "manual"}
                  onChange={(e) => patchItem(c, i.id, { calculation: e.target.value === "attendance" ? "attendance" : "manual" })}>
                  <option value="manual">Nilai manual</option>
                  <option value="attendance">Rumus absen</option>
                </select>
                {i.calculation === "attendance" ? <span className="muted">Maks {ATTENDANCE_MAX}</span> : <label className="w">Maks
                  <input type="number" min={1} step="any" value={i.max}
                    onChange={(e) => patchItem(c, i.id, { max: Number(e.target.value) })} />
                </label>}
                <button type="button" className="ghost" aria-label="Hapus komponen"
                  onClick={() => patch(c.id, { items: c.items.filter((x) => x.id !== i.id) })}>×</button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => patch(c.id, { items: [...c.items, { id: uid(), name: "Komponen baru", max: 100 }] })}>
            Tambah komponen
          </button>
        </fieldset>
      ))}
      <div className="row">
        <button disabled={saving} type="button" onClick={() => change([...cats, { id: uid(), name: "Kategori baru", weight: 0, items: [{ id: uid(), name: "Komponen 1", max: 100 }] }])}>
          Tambah kategori
        </button>
        <button className="primary" disabled={saved || saving}>{saving ? "Menyimpan…" : saved ? "Tersimpan" : "Simpan perubahan"}</button>
      </div>
    </form>
  );
}

/* ---------- Tabel nilai ---------- */
function Gradebook({ course, onImport, syncStudentAccounts, syncingAccounts }: CourseViewProps) {
  const [students, setStudents] = useState<Student[]>([]);
  const [name, setName] = useState("");
  const [nim, setNim] = useState("");
  const [error, setError] = useState("");
  const [accountsOpen, setAccountsOpen] = useState(false);
  const [addingStudent, setAddingStudent] = useState(false);
  const [accountStatus, setAccountStatus] = useState("");
  const [selectedStudentId, setSelectedStudentId] = useState<string>();
  const [markedStudentId, setMarkedStudentId] = useState<string>();
  const [draft, setDraft] = useState<{ studentId: string; itemId: string; value: number | null }>();
  const cats = course.categories;
  const hasAttendance = cats.some((category) => category.items.some((item) => item.calculation === "attendance"));
  const hasManualItems = cats.some((category) => category.items.some((item) => item.calculation !== "attendance"));
  const markedStudent = students.find((student) => student.id === markedStudentId);
  const eligible = useMemo(() => students.filter((student) => validNim(student.nim)), [students]);
  useEffect(() => watchStudents(course.id, setStudents, () => setError("Daftar mahasiswa gagal dimuat.")), [course.id]);

  const createStudent = async () => {
    if (!name.trim() || addingStudent) return;
    setAddingStudent(true);
    setError("");
    setAccountStatus("");
    try {
      const accounts = await addStudent(course.id, name.trim(), nim.trim());
      setAccountStatus(accountPreparationMessage(accounts));
      setName(""); setNim("");
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      setError(["Format NIM tidak valid.", "NIM sudah terdaftar di kelas ini."].includes(message)
        ? message : "Mahasiswa gagal ditambahkan. Coba lagi.");
    } finally {
      setAddingStudent(false);
    }
  };

  const setScore = (s: Student, item: Item, input: HTMLInputElement) => {
    if (!input.reportValidity()) return;
    const value = input.value === "" ? null : input.valueAsNumber;
    const field = item.calculation === "attendance" ? "absences" : "scores";
    if (value === (s[field]?.[item.id] ?? null)) return;
    setError("");
    void saveGrade(course.id, s.id, { itemId: item.id, field, value }).catch(() => setError("Nilai gagal disimpan. Coba lagi."));
  };

  const exportCsv = () => {
    const categoryHeaders = cats.map((c) => `${c.name} (${c.weight}%) / ${categoryMaximum(c)}`);
    const head = ["Nama", "NIM", ...categoryHeaders, "Bonus", "Nilai akhir", "Huruf / status"];
    const rows = students.map((s) => {
      const { score, letter } = finalGrade(cats, s);
      return [s.name, s.nim, ...cats.map((c) => categoryGrade(c, s)), s.bonus, score ?? "", letter];
    });
    const csv = [head, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = `${course.name}.csv`;
    a.click();
  };

  return (
    <section className="grade-panel">
      <div className="grade-heading">
        <h2>Daftar mahasiswa <span>{students.length}</span></h2>
        <div className="row">
          {firebase && <button disabled={!eligible.length} onClick={() => setAccountsOpen(true)}>Akun Student</button>}
          <button onClick={onImport}>Impor Excel</button>
          <button onClick={exportCsv} disabled={!students.length}>Unduh CSV</button>
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {accountStatus && <p role="status" className="muted attendance-note">{accountStatus}</p>}
      <div className="row bar">
        <input value={name} placeholder="Nama mahasiswa" disabled={addingStudent} onChange={(e) => setName(e.target.value)} />
        <input value={nim} placeholder="NIM" disabled={addingStudent} onChange={(e) => setNim(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && createStudent()} />
        <button className="primary" disabled={addingStudent} onClick={createStudent}>{addingStudent ? "Menambahkan…" : "Tambah mahasiswa"}</button>
      </div>
      {hasAttendance && <p className="muted attendance-note">Isi jumlah absen. Kolom kosong dihitung sebagai 0 absen. Lebih dari {ATTENDANCE_LIMIT} absen menghasilkan WF.</p>}
      <div className="scroll grade-table" tabIndex={0} aria-label="Tabel nilai mahasiswa">
        <table>
          <thead>
            <tr>
              <th rowSpan={2} className="stick">Nama</th>
              {cats.map((c) => (
                <th key={c.id} colSpan={c.items.length + 1} className="grp">{c.name} · {c.weight}%</th>
              ))}
              <th rowSpan={2}>Bonus</th><th rowSpan={2} className="final">Nilai akhir</th><th rowSpan={2} className="final">Huruf / status</th><th rowSpan={2} />
            </tr>
            <tr>
              {cats.flatMap((c) => [
                ...c.items.map((i) => <th key={i.id}>{i.name}<small>{i.calculation === "attendance" ? "Jumlah absen" : `/${i.max}`}</small></th>),
                <th key={c.id + "t"} className="sub">Skor <small>/ {categoryMaximum(c)}</small></th>,
              ])}
            </tr>
          </thead>
          <tbody>
            {students.map((s) => {
              const displayed = draft?.studentId === s.id
                ? { ...s, absences: { ...s.absences, [draft.itemId]: draft.value } }
                : s;
              const { score, letter } = finalGrade(cats, displayed);
              return (
                <tr key={s.id} className={selectedStudentId === s.id ? "selected-student" : undefined}
                  onClick={() => setSelectedStudentId(s.id)} onFocus={() => setSelectedStudentId(s.id)}>
                  <td className="stick">
                    <button type="button" className="student-row-name"
                      aria-current={selectedStudentId === s.id ? "true" : undefined}>{s.name}</button>
                    <small>{s.nim}</small>
                    {hasManualItems && <button type="button" className="ghost exam-note-link"
                      aria-label={`Penanda nilai untuk ${s.name}`}
                      onClick={() => setMarkedStudentId(s.id)}>Penanda nilai</button>}
                  </td>
                  {cats.flatMap((c) => [
                    ...c.items.map((i) => {
                      const attendance = i.calculation === "attendance";
                      const mark = attendance ? undefined : readAssessmentMark(s.examNotes?.[i.id]);
                      const value = attendance ? s.absences?.[i.id] : s.scores[i.id];
                      return (
                        <td key={i.id} className={mark ? "exam-flagged-cell" : undefined} data-assessment={mark?.status}>
                          <input type="number" min={0} max={attendance ? undefined : i.max}
                            step={attendance ? 1 : "any"} key={String(value)}
                            aria-label={`${attendance ? "Jumlah absen" : i.name} – ${s.name}`} defaultValue={value ?? ""}
                            onChange={attendance ? (e) => {
                              const input = e.currentTarget;
                              if (input.validity.valid) {
                                setDraft({ studentId: s.id, itemId: i.id, value: input.value === "" ? null : input.valueAsNumber });
                              }
                            } : undefined}
                            onBlur={(e) => {
                              if (attendance) setDraft(undefined);
                              setScore(s, i, e.currentTarget);
                            }} />
                          {attendance && !attendanceOnly(c) && <small>{attendanceLabel(displayed.absences?.[i.id])}</small>}
                          {mark && <span className="exam-flag">{assessmentLabel(mark)}</span>}
                        </td>
                      );
                    }),
                    <td key={c.id + "t"} className="sub">{categoryLabel(c, displayed)}</td>,
                  ])}
                  <td>
                    <input type="number" min={0} step="any" key={"b" + s.bonus} defaultValue={s.bonus}
                      aria-label={`Bonus – ${s.name}`}
                      onBlur={(e) => {
                        const input = e.currentTarget;
                        if (!input.reportValidity()) return;
                        const bonus = input.value === "" ? 0 : input.valueAsNumber;
                        if (bonus === s.bonus) return;
                        setError("");
                        void saveGrade(course.id, s.id, { bonus }).catch(() => setError("Bonus gagal disimpan. Coba lagi."));
                      }} />
                  </td>
                  <td className="final">{score ?? "—"}</td>
                  <td className={score === null ? "final grade-wf" : "final"}>{letter}</td>
                  <td><button className="ghost" aria-label={`Hapus ${s.name}`}
                    onClick={() => confirm(`Hapus ${s.name}?`) && deleteStudent(course.id, s.id)}>×</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!students.length && <p className="muted">Belum ada mahasiswa. Tambahkan nama dan NIM di atas.</p>}
      </div>
      {accountsOpen && <StudentAccountDialog courseId={course.id} students={eligible} syncStudentAccounts={syncStudentAccounts}
        syncingAccounts={syncingAccounts} close={() => setAccountsOpen(false)} />}
      {markedStudent && <AssessmentMarkDialog key={markedStudent.id} course={course} student={markedStudent}
        close={() => setMarkedStudentId(undefined)} />}
    </section>
  );
}
