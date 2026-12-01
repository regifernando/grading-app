import type { AssessmentMark, AssessmentStatus } from "./types";

export const assessmentLabels: Record<AssessmentStatus, string> = {
  perfect: "Perfect",
  good: "Baik",
  improve: "Perlu perbaikan",
  late: "Terlambat",
  cheating: "Mencontek",
  custom: "Lainnya",
};

export function readAssessmentMark(value: string | AssessmentMark | undefined): AssessmentMark | undefined {
  if (typeof value === "string") return { status: "cheating", note: value };
  return value;
}

export function assessmentLabel(mark: AssessmentMark) {
  return mark.status === "custom" ? (mark.label || assessmentLabels.custom) : assessmentLabels[mark.status];
}
