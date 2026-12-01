import type { Category, GroupPlan, ProjectGroup, Student } from "./types";

export class GroupGradeError extends Error {}

export function manualGradeItems(categories: Category[]) {
  return categories.flatMap((category) => category.items.filter((item) => item.calculation !== "attendance")
    .map((item) => ({ ...item, label: `${category.name} · ${item.name}` })));
}

export function groupGradeEntries(plan: GroupPlan, categories: Category[]) {
  const item = manualGradeItems(categories).find(({ id }) => id === plan.gradeItemId);
  if (!item) throw new GroupGradeError("Pilih komponen nilai yang masih tersedia di mata kuliah ini.");
  const scores = new Map<string, number>();
  for (const group of plan.groups) {
    if (group.score == null) continue;
    if (!Number.isFinite(group.score) || group.score < 0 || group.score > item.max) {
      throw new GroupGradeError(`Nilai kelompok harus antara 0 dan ${item.max}.`);
    }
    for (const member of group.members) {
      if (scores.has(member.id)) throw new GroupGradeError("Ada mahasiswa yang tercatat lebih dari sekali dalam kelompok bernilai.");
      scores.set(member.id, group.score);
    }
  }
  if (!scores.size) throw new GroupGradeError("Isi nilai minimal satu kelompok.");
  return { item, scores };
}

export function randomGroups(students: Pick<Student, "id" | "name">[], count: number): ProjectGroup[] {
  if (!Number.isInteger(count) || count < 1 || count > students.length) {
    throw new RangeError("Jumlah kelompok harus antara 1 dan jumlah mahasiswa.");
  }
  const members = students.map(({ id, name }) => ({ id, name }));
  for (let index = members.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [members[index], members[other]] = [members[other], members[index]];
  }
  const groups: ProjectGroup[] = Array.from({ length: count }, () => ({ members: [], topic: "" }));
  members.forEach((member, index) => groups[index % count].members.push(member));
  return groups;
}

export function moveGroupMember(groups: ProjectGroup[], memberId: string, from: number, to: number) {
  const source = groups[from];
  const target = groups[to];
  const member = source?.members.find(({ id }) => id === memberId);
  if (from === to || !member || !target || target.members.some(({ id }) => id === memberId)) return groups;
  return groups.map((group, index) => index === from
    ? { ...group, members: group.members.filter(({ id }) => id !== memberId) }
    : index === to ? { ...group, members: [...group.members, member] } : group);
}
