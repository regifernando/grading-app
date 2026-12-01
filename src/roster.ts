import type { CourseDetails, StudentIdentity } from "./types";

export const MAX_ROSTER_SIZE = 400;
export const normalizeNim = (value: string) => value.split("/", 1)[0].trim().toUpperCase();
export const validNim = (value: string) => /^[A-Z0-9][A-Z0-9.-]{0,63}$/.test(value);

type RosterSheet = { sheet: string; data: unknown[][] };
export class RosterError extends Error {}
export type Roster = {
  courseName: string;
  details: CourseDetails;
  students: StudentIdentity[];
  duplicates: number;
  invalidRows: number[];
};

const cellText = (value: unknown) => typeof value === "string" ? value.trim() : "";
const label = (value: unknown) => cellText(value).toLowerCase().replace(/[^a-z0-9]/g, "");
const nimLabels = new Set(["nim", "nimnoreg", "noregis", "nomorindukmahasiswa", "studentid"]);
const nameLabels = new Set(["nama", "namamahasiswa", "studentname", "name", "namalengkap"]);

export function parseRoster(sheets: RosterSheet[], filename: string): Roster {
  for (const sheet of sheets) {
    const header = sheet.data.findIndex((row) => row.some((value) => nimLabels.has(label(value))) &&
      row.some((value) => nameLabels.has(label(value))));
    if (header < 0) continue;

    const headings = sheet.data[header];
    const nimColumn = headings.findIndex((value) => nimLabels.has(label(value)));
    const nameColumn = headings.findIndex((value) => nameLabels.has(label(value)));
    const roster: Roster = { courseName: "", details: {}, students: [], duplicates: 0, invalidRows: [] };
    const seen = new Set<string>();
    for (let index = header + 1; index < sheet.data.length; index++) {
      const row = sheet.data[index];
      const name = cellText(row[nameColumn]);
      const rawNim = cellText(row[nimColumn]);
      if (!row.some((value) => value !== null && value !== undefined && value !== "")) continue;
      const nim = normalizeNim(rawNim);
      if (!name || !validNim(nim)) {
        roster.invalidRows.push(index + 1);
        continue;
      }
      if (seen.has(nim)) {
        roster.duplicates++;
        continue;
      }
      seen.add(nim);
      const registrationNumber = rawNim.split("/")[1]?.trim();
      roster.students.push(registrationNumber ? { name, nim, registrationNumber } : { name, nim });
    }

    const metadata = new Map<string, string>();
    for (const [key, ...rest] of sheet.data.slice(0, header)) {
      const value = rest.map(cellText).find((part) => part && part !== ":");
      if (value) metadata.set(label(key), value.replace(/^:\s*/, ""));
    }
    const subject = metadata.get("subjectname") ?? metadata.get("matakuliah") ?? metadata.get("course");
    const [credits, parallel] = (metadata.get("creditparallel") ?? "").split("/").map((value) => value.trim());
    const details: CourseDetails = {};
    const code = metadata.get("subjectcode") ?? metadata.get("coursecode") ?? filename.match(/^[A-Z]{2,}\d{2,}(?=[ _.-])/i)?.[0].toUpperCase();
    const schedule = metadata.get("schedule") ?? metadata.get("jadwal");
    const teacher = metadata.get("teacher") ?? metadata.get("dosen");
    if (code) details.code = code;
    if (credits) details.credits = credits;
    if (parallel) details.parallel = parallel;
    if (schedule) details.schedule = schedule;
    if (teacher) details.teacher = teacher;
    roster.details = details;
    if (subject) roster.courseName = [code, subject, parallel && `Paralel ${parallel}`].filter(Boolean).join(" · ");
    return roster;
  }
  throw new RosterError("Kolom NIM dan nama mahasiswa tidak ditemukan di file Excel.");
}

export async function readRoster(file: File) {
  if (!/\.xlsx$/i.test(file.name) || file.size > 5 * 1024 * 1024) {
    throw new RosterError("Pilih file .xlsx dengan ukuran maksimal 5 MB.");
  }
  const { default: readWorkbook } = await import("read-excel-file/browser");
  const sheets = await readWorkbook(file, { parseNumber: (number) => number });
  const roster = parseRoster(sheets, file.name);
  if (roster.students.length > MAX_ROSTER_SIZE) {
    throw new RosterError(`Maksimal ${MAX_ROSTER_SIZE} mahasiswa per impor. Bagi daftar menjadi beberapa file.`);
  }
  return roster;
}
