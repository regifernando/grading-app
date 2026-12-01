import type { Category, Student } from "./types";

// Batas bawah nilai -> huruf. Ubah sesuai aturan kampus.
export const GRADES = [
  { min: 96, letter: "A" }, { min: 91, letter: "A-" }, { min: 85, letter: "B+" },
  { min: 80, letter: "B" }, { min: 75, letter: "B-" }, { min: 70, letter: "C+" },
  { min: 60, letter: "C" }, { min: 50, letter: "D" }, { min: 0, letter: "E" },
];

export const uid = () => crypto.randomUUID().slice(0, 8);

export const ATTENDANCE_MAX = 10;
export const ATTENDANCE_LIMIT = 7;
export const ATTENDANCE_WITHDRAWAL = "WF";

export function attendanceScore(absences: number | null | undefined): number {
  return Math.ceil(Math.max(0, ATTENDANCE_MAX - (absences ?? 0) * (ATTENDANCE_MAX / ATTENDANCE_LIMIT)));
}

export const isAttendanceWithdrawal = (absences: number | null | undefined) => (absences ?? 0) > ATTENDANCE_LIMIT;
export const attendanceLabel = (absences: number | null | undefined) =>
  isAttendanceWithdrawal(absences) ? ATTENDANCE_WITHDRAWAL : `${attendanceScore(absences)}/${ATTENDANCE_MAX}`;

export const attendanceOnly = (category: Category) => category.items.length === 1 &&
  category.items[0].calculation === "attendance";

export const categoryMaximum = (category: Category) => attendanceOnly(category) ? ATTENDANCE_MAX : category.weight || 0;

function categoryHasWithdrawal(category: Category, student: Pick<Student, "absences">) {
  return category.items.some((item) => item.calculation === "attendance" &&
    isAttendanceWithdrawal(student.absences?.[item.id]));
}

/** Rata-rata persentase komponen dalam satu kategori (0–100). */
export function categoryScore(cat: Category, student: Pick<Student, "scores" | "absences">): number {
  if (!cat.items.length) return 0;
  const sum = cat.items.reduce((total, item) => {
    if (item.calculation === "attendance") {
      return total + attendanceScore(student.absences?.[item.id]) / ATTENDANCE_MAX * 100;
    }
    return total + Math.min((student.scores[item.id] ?? 0) / (item.max || 100), 1) * 100;
  }, 0);
  return sum / cat.items.length;
}

export function categoryGrade(category: Category, student: Pick<Student, "scores" | "absences">) {
  if (categoryHasWithdrawal(category, student)) return ATTENDANCE_WITHDRAWAL;
  if (attendanceOnly(category)) return attendanceScore(student.absences?.[category.items[0].id]);
  return Number((categoryScore(category, student) * categoryMaximum(category) / 100).toFixed(2));
}

export function categoryLabel(category: Category, student: Pick<Student, "scores" | "absences">) {
  const grade = categoryGrade(category, student);
  return typeof grade === "number" ? `${grade}/${categoryMaximum(category)}` : grade;
}

export const totalWeight = (cats: Category[]) => cats.reduce((a, c) => a + (c.weight || 0), 0);

/** Nilai akhir = jumlah (skor kategori x bobot) / total bobot + bonus, maksimum 100. */
function weightedScore(cats: Category[], st: Student): number {
  const w = totalWeight(cats);
  if (!w) return 0;
  const base = cats.reduce((a, c) => a + categoryScore(c, st) * c.weight, 0) / w;
  return Math.min(base + (st.bonus || 0), 100);
}

export const letterOf = (n: number) => GRADES.find((g) => Math.round(n) >= g.min)?.letter ?? "E";

export function finalGrade(categories: Category[], student: Student): { score: number | null; letter: string } {
  if (categories.some((category) => categoryHasWithdrawal(category, student))) {
    return { score: null, letter: ATTENDANCE_WITHDRAWAL };
  }
  const score = Math.round(weightedScore(categories, student));
  return { score, letter: letterOf(score) };
}
