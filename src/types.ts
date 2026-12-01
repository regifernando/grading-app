export type Item = { id: string; name: string; max: number; calculation?: "manual" | "attendance" };
export type Category = { id: string; name: string; weight: number; items: Item[] };
export type CourseDetails = {
  code?: string;
  parallel?: string;
  credits?: string;
  schedule?: string;
  teacher?: string;
};
export type Course = {
  id: string;
  name: string;
  ownerId: string;
  categories: Category[];
  details?: CourseDetails;
  archived?: boolean;
  deleting?: boolean;
  hasGroupPlans?: boolean;
};
export type StudentIdentity = { name: string; nim: string; registrationNumber?: string };
export type ProjectGroup = { topic: string; members: { id: string; name: string }[]; score?: number | null };
export type GroupPlan = { id: string; title: string; groups: ProjectGroup[]; revision: number; gradeItemId?: string };
export type AssessmentStatus = "perfect" | "good" | "improve" | "late" | "cheating" | "custom";
export type AssessmentMark = { status: AssessmentStatus; note: string; label?: string };
export type Student = {
  id: string;
  accountUid?: string;
  accountMode?: "password";
  scores: Record<string, number | null>;
  absences?: Record<string, number | null>;
  examNotes?: Record<string, string | AssessmentMark>;
  bonus: number;
} & StudentIdentity;
