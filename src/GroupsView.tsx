import { useEffect, useRef, useState, type DragEvent } from "react";
import { GroupGradeOverwriteError, GroupPlanConflictError, saveGroupPlan, watchGroupPlans, watchStudents } from "./gradebook";
import { GroupGradeError, manualGradeItems, moveGroupMember, randomGroups } from "./groups";
import type { Course, GroupPlan, ProjectGroup, Student } from "./types";

const newPlan = (): GroupPlan => ({ id: crypto.randomUUID(), title: "", groups: [], revision: 0 });

export default function GroupsView({ course }: { course: Course }) {
  const courseId = course.id;
  const [students, setStudents] = useState<Student[]>();
  const [plans, setPlans] = useState<GroupPlan[]>([]);
  const [draft, setDraft] = useState(newPlan);
  const [groupCount, setGroupCount] = useState<string>();
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const [movingMember, setMovingMember] = useState<string>();
  const [dragging, setDragging] = useState<{ id: string; group: number }>();
  const [dropGroup, setDropGroup] = useState<number>();
  const [groupStatus, setGroupStatus] = useState("");
  const activeDrag = useRef<typeof dragging>();

  useEffect(() => watchStudents(courseId, setStudents, () => setLoadError("Daftar mahasiswa gagal dimuat.")), [courseId]);
  useEffect(() => watchGroupPlans(courseId, setPlans, () => setLoadError("Pembagian tersimpan gagal dimuat. Periksa koneksi dan aturan Firestore.")), [courseId]);

  const countText = groupCount ?? (students?.length ? String(Math.ceil(students.length / 4)) : "");
  const count = Number(countText);
  const canDraw = !!students?.length && Number.isInteger(count) && count >= 1 && count <= students.length;
  const canSave = draft.groups.length > 0 && count === draft.groups.length && !!draft.title.trim();
  const minimumSize = canDraw ? Math.floor(students.length / count) : 0;
  const maximumSize = canDraw ? Math.ceil(students.length / count) : 0;
  const size = minimumSize === maximumSize ? String(minimumSize) : `${minimumSize}–${maximumSize}`;
  const components = manualGradeItems(course.categories);
  const component = components.find(({ id }) => id === draft.gradeItemId);
  const hasScores = draft.groups.some((group) => group.score != null);

  const openPlan = (plan: GroupPlan) => {
    setDraft(plan);
    setGroupCount(plan.groups.length ? String(plan.groups.length) : undefined);
    setError("");
    setSaved("");
    setMovingMember(undefined);
    setGroupStatus("");
  };

  const draw = () => {
    if (!students || !canDraw) return;
    if (hasScores && !confirm("Acak ulang anggota dan kosongkan nilai di pembagian ini? Nilai mahasiswa yang sudah diterapkan tetap tersimpan.")) return;
    const groups = randomGroups(students, count);
    setDraft((current) => ({ ...current, groups: groups.map((group, index) =>
      ({ ...group, topic: current.groups[index]?.topic ?? "" })) }));
    setError("");
    setSaved("");
    setMovingMember(undefined);
    setGroupStatus("");
  };

  const addGroup = () => {
    const nextNumber = draft.groups.length + 1;
    setDraft({ ...draft, groups: [...draft.groups, { topic: "", members: [] }] });
    setGroupCount(String(nextNumber));
    setSaved("");
    setError("");
    setGroupStatus(`Kelompok ${nextNumber} ditambahkan.`);
  };

  const changeComponent = (gradeItemId: string) => {
    if (hasScores && !confirm("Ganti komponen dan kosongkan nilai di pembagian ini? Nilai yang sudah diterapkan tetap tersimpan.")) return;
    setDraft((current) => ({ ...current, gradeItemId,
      groups: current.groups.map((group) => ({ ...group, score: null })) }));
    setSaved("");
    setError("");
  };

  const changeGroup = (index: number, fields: Partial<ProjectGroup>) => {
    setDraft((current) => ({ ...current, groups: current.groups.map((group, position) =>
      position === index ? { ...group, ...fields } : group) }));
    setSaved("");
  };

  const moveMember = (id: string, from: number, to: number) => {
    if (saving) return;
    const member = draft.groups[from]?.members.find((entry) => entry.id === id);
    const groups = moveGroupMember(draft.groups, id, from, to);
    if (!member || groups === draft.groups) return;
    setDraft({ ...draft, groups });
    setMovingMember(undefined);
    setSaved("");
    setGroupStatus(`${member.name} dipindahkan ke Kelompok ${to + 1}.`);
  };

  const startDrag = (event: DragEvent, id: string, group: number) => {
    if (saving || draft.groups.length < 2) { event.preventDefault(); return; }
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", id);
    activeDrag.current = { id, group };
    setDragging(activeDrag.current);
  };

  const endDrag = () => {
    activeDrag.current = undefined;
    setDragging(undefined);
    setDropGroup(undefined);
  };

  const dragOverGroup = (event: DragEvent, group: number) => {
    if (!activeDrag.current || activeDrag.current.group === group || saving) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropGroup(group);
  };

  const dropMember = (event: DragEvent, group: number) => {
    const source = activeDrag.current;
    if (!source) return;
    event.preventDefault();
    moveMember(source.id, source.group, group);
    endDrag();
  };

  const save = async (applyGrades: boolean) => {
    if (!canSave || saving) return;
    setSaving(true);
    setError("");
    setSaved("");
    const plan = { ...draft, title: draft.title.trim(),
      groups: draft.groups.map((group) => ({ ...group, topic: group.topic.trim() })) };
    try {
      let applied;
      try {
        applied = await saveGroupPlan(courseId, plan, applyGrades ? { overwrite: false } : undefined);
      } catch (error) {
        if (!(error instanceof GroupGradeOverwriteError)) throw error;
        if (!confirm(`Ganti nilai yang sudah terisi untuk ${error.count} mahasiswa pada komponen ini?`)) return;
        applied = await saveGroupPlan(courseId, plan, { overwrite: true });
      }
      setDraft({ ...plan, revision: plan.revision + 1 });
      setSaved(applyGrades ? `Nilai ${component?.label} diterapkan ke ${applied} mahasiswa.` : "Pembagian kelompok tersimpan.");
    } catch (error) {
      setError(error instanceof GroupPlanConflictError
        ? "Pembagian diubah di tempat lain. Buka lagi pembagian tersimpan sebelum menyimpan."
        : error instanceof GroupGradeError ? error.message
          : "Pembagian gagal disimpan. Periksa koneksi dan aturan Firestore, lalu coba lagi.");
    } finally {
      setSaving(false);
    }
  };

  return <section className="grade-panel groups-panel" aria-labelledby="groups-heading">
    <div className="grade-heading">
      <h2 id="groups-heading">Pembagian kelompok</h2>
      <button type="button" disabled={saving} onClick={() => openPlan(newPlan())}>Pembagian baru</button>
    </div>
    {loadError && <p className="error" role="alert">{loadError}</p>}
    {plans.length > 0 && <div className="group-plan-library">
      <h3>Pembagian tersimpan</h3>
      <div className="row">
        {[...plans].sort((a, b) => a.title.localeCompare(b.title, "id")).map((plan) =>
          <button type="button" key={plan.id} disabled={saving} onClick={() => openPlan(plan)}
            aria-current={draft.id === plan.id ? "true" : undefined}>{plan.title}</button>)}
      </div>
    </div>}
    <form className="group-plan-form" noValidate onSubmit={(event) => { event.preventDefault(); void save(false); }}>
      <div className="group-plan-controls">
        <label>Nama kegiatan
          <input value={draft.title} placeholder="Contoh: Mini Project" maxLength={100} required disabled={saving}
            onChange={(event) => { setDraft({ ...draft, title: event.target.value }); setSaved(""); }} />
        </label>
        <label>Jumlah kelompok
          <input type="number" min={1} max={students?.length || undefined} step={1}
            aria-describedby="group-roster-count" value={countText} disabled={!students?.length || saving}
            onChange={(event) => setGroupCount(event.target.value)} />
        </label>
        <button type="button" disabled={!canDraw || saving} onClick={draw}>
          {draft.groups.length ? "Acak ulang" : "Acak kelompok"}
        </button>
      </div>
      <p id="group-roster-count" className="muted">
        {students === undefined ? "Memuat daftar mahasiswa…" : students.length
          ? `${students.length} mahasiswa di kelas${canDraw ? ` · ${size} anggota per kelompok` : ""}`
          : "Tambahkan mahasiswa dari tab Nilai mahasiswa untuk mulai mengacak."}
      </p>
      {draft.groups.length > 0 && <div className="group-grading">
        <label>Komponen penilaian
          <select value={component?.id ?? ""} disabled={saving || !components.length}
            onChange={(event) => changeComponent(event.target.value)}>
            <option value="">Pilih komponen nilai</option>
            {components.map((item) => <option key={item.id} value={item.id}>{item.label} (maks. {item.max})</option>)}
          </select>
        </label>
        <p className="muted">{components.length
          ? "Nilai kelompok diberikan ke semua anggotanya. Kelompok yang nilainya kosong akan dilewati."
          : "Tambahkan komponen nilai manual di tab Kategori & bobot untuk memberi nilai kelompok."}</p>
      </div>}
      {draft.groups.length > 1 && <p className="muted group-move-note">
        Seret nama anggota ke kartu kelompok lain atau pilih Pindahkan. Simpan pembagian untuk menyimpan perubahan.
      </p>}
      {draft.groups.length > 0 && <div className="project-groups">
        {draft.groups.map((group, index) => (
          <section className={`project-group${dropGroup === index ? " group-drop-target" : ""}`} key={index}
            aria-label={`Kelompok ${index + 1}`}
            onDragOver={(event) => dragOverGroup(event, index)}
            onDragLeave={(event) => {
              if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
              if (dropGroup === index) setDropGroup(undefined);
            }}
            onDrop={(event) => dropMember(event, index)}>
            <header><h3>Kelompok {index + 1}</h3><span>{group.members.length} anggota</span></header>
            {group.members.length ? <ol className="group-members">{group.members.map((member) => (
              <li key={member.id}>
                <div className={`group-member${dragging?.id === member.id ? " group-member-dragging" : ""}`}>
                  <span className="group-member-name" draggable={!saving && draft.groups.length > 1}
                    onDragStart={(event) => startDrag(event, member.id, index)}
                    onDragEnd={endDrag}>{member.name}</span>
                  {draft.groups.length > 1 && <button type="button" className="ghost group-member-move"
                    disabled={saving} aria-label={`Pindahkan ${member.name}`}
                    aria-expanded={movingMember === member.id}
                    onClick={() => setMovingMember(movingMember === member.id ? undefined : member.id)}>Pindahkan</button>}
                  {movingMember === member.id && <select autoFocus aria-label={`Kelompok tujuan untuk ${member.name}`}
                    value="" disabled={saving} onChange={(event) => moveMember(member.id, index, Number(event.target.value))}>
                    <option value="" disabled>Pindahkan ke…</option>
                    {draft.groups.map((_, target) => target === index ? null :
                      <option key={target} value={target}>Kelompok {target + 1}</option>)}
                  </select>}
                </div>
              </li>
            ))}</ol> : <p className="group-empty muted">Belum ada anggota. Seret anggota ke sini.</p>}
            <label>Topik proyek
              <input value={group.topic} maxLength={120} placeholder="Opsional" disabled={saving}
                aria-label={`Topik Kelompok ${index + 1}`}
                onChange={(event) => changeGroup(index, { topic: event.target.value })} />
            </label>
            {component && <label>Nilai kelompok (maks. {component.max})
              <input type="number" min={0} max={component.max} step="any" value={group.score ?? ""}
                placeholder="Belum diisi" disabled={saving} aria-label={`Nilai Kelompok ${index + 1}`}
                onChange={(event) => changeGroup(index, {
                  score: event.target.value === "" ? null : event.target.valueAsNumber,
                })} />
            </label>}
          </section>
        ))}
        <button type="button" className="group-add" disabled={saving} onClick={addGroup}>
          <span aria-hidden="true">＋</span> Tambah kelompok
        </button>
      </div>}
      {groupStatus && <p className="muted group-move-note" role="status">{groupStatus}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {saved && <p className="total ok" role="status">{saved}</p>}
      {draft.groups.length > 0 && count !== draft.groups.length &&
        <p className="muted">Acak ulang untuk menerapkan jumlah kelompok yang baru.</p>}
      {draft.groups.length > 0 && <div className="row">
        <button className={component ? undefined : "primary"} disabled={saving || !canSave}>
          {saving ? "Menyimpan…" : "Simpan pembagian"}
        </button>
        {component && <button type="button" className="primary" disabled={saving || !canSave || !hasScores}
          onClick={() => void save(true)}>Simpan dan terapkan nilai</button>}
      </div>}
    </form>
  </section>;
}
