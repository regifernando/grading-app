import { useEffect, useRef, useState } from "react";
import { assessmentLabel, assessmentLabels, readAssessmentMark } from "./assessment";
import { saveAssessmentMark } from "./gradebook";
import { manualGradeItems } from "./groups";
import type { AssessmentMark, AssessmentStatus, Course, Student } from "./types";

export default function AssessmentMarkDialog({ course, student, close }: { course: Course; student: Student; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const items = manualGradeItems(course.categories);
  const [itemId, setItemId] = useState(() =>
    items.find((item) => student.examNotes?.[item.id] !== undefined)?.id ?? (items.length === 1 ? items[0].id : ""));
  const initialMark = readAssessmentMark(student.examNotes?.[itemId]);
  const [status, setStatus] = useState<AssessmentStatus | "">(initialMark?.status ?? "");
  const [label, setLabel] = useState(initialMark?.label ?? "");
  const [note, setNote] = useState(initialMark?.note ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const selected = items.some((item) => item.id === itemId);
  const marked = selected && !!readAssessmentMark(student.examNotes?.[itemId]);

  useEffect(() => { dialog.current?.showModal(); }, []);

  const save = async (value: AssessmentMark | null) => {
    if (saving || !selected) return;
    setSaving(true);
    setError("");
    try {
      await saveAssessmentMark(course.id, student.id, itemId, value);
      close();
    } catch {
      setError("Penanda nilai gagal disimpan. Coba lagi.");
    } finally {
      setSaving(false);
    }
  };

  return <dialog ref={dialog} className="import-dialog exam-note-dialog" aria-labelledby="exam-note-heading"
    onCancel={(event) => { event.preventDefault(); if (!saving) close(); }}>
    <form onSubmit={(event) => {
      event.preventDefault();
      if (status && (status !== "custom" || label.trim())) {
        void save({ status, note: note.trim(), ...(status === "custom" ? { label: label.trim() } : {}) });
      }
    }}>
      <h2 id="exam-note-heading">Penanda nilai</h2>
      <p>{student.name}{student.nim && ` · ${student.nim}`}</p>
      <label>Komponen penilaian
        <select value={selected ? itemId : ""} required disabled={saving} onChange={(event) => {
          const id = event.target.value;
          const mark = readAssessmentMark(student.examNotes?.[id]);
          setItemId(id);
          setStatus(mark?.status ?? "");
          setLabel(mark?.label ?? "");
          setNote(mark?.note ?? "");
          setError("");
        }}>
          <option value="">Pilih komponen penilaian</option>
          {items.map((item) => {
            const mark = readAssessmentMark(student.examNotes?.[item.id]);
            return <option key={item.id} value={item.id}>{item.label}{mark ? ` · ${assessmentLabel(mark)}` : ""}</option>;
          })}
        </select>
      </label>
      {selected && <label>Jenis penanda
        <select value={status} required disabled={saving} onChange={(event) => setStatus(event.target.value as AssessmentStatus | "")}>
          <option value="">Pilih jenis penanda</option>
          {Object.entries(assessmentLabels).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select>
      </label>}
      {selected && status === "custom" && <label>Nama penanda
        <input value={label} required maxLength={40} disabled={saving} onChange={(event) => setLabel(event.target.value)} />
      </label>}
      {selected && <label>Keterangan untuk mahasiswa
        <textarea value={note} maxLength={300} rows={3} placeholder="Opsional" disabled={saving}
          onChange={(event) => setNote(event.target.value)} />
      </label>}
      {error && <p className="error" role="alert">{error}</p>}
      <footer className="row">
        <button type="button" disabled={saving} onClick={close}>Batal</button>
        {marked && <button type="button" disabled={saving} onClick={() => void save(null)}>Hapus tanda</button>}
        <button className="primary" disabled={saving || !selected || !status || (status === "custom" && !label.trim())}>
          {saving ? "Menyimpan…" : "Simpan penanda"}
        </button>
      </footer>
    </form>
  </dialog>;
}
