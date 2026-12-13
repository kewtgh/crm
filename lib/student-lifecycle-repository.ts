import { databaseJson, databaseRequest } from "./db/gateway";
import { studentFollowupsSchema, studentTimelineSchema } from "./student-lifecycle-contract";

export async function studentLifecyclePage(studentId: string, page: number, timeline: boolean) {
  const visible = await databaseJson<{ id: string }[]>(`/db/table/students?select=id&id=eq.${studentId}&limit=1`);
  if (!visible.length) return null;

  const pageSize = timeline ? 12 : 6;
  const view = timeline ? "student_lifecycle_events" : "student_lifecycle_followups";
  const order = timeline ? "event_on.desc,event_kind.asc,source_id.asc" : "due_on.asc.nullslast,work_kind.asc,source_id.asc";
  const params = new URLSearchParams({ student_id: `eq.${studentId}`, order });
  const response = await databaseRequest(`/db/table/${view}?${params}`, {
    dateOnly: true,
    headers: { Prefer: "count=exact", Range: `${(page - 1) * pageSize}-${page * pageSize - 1}` },
  });
  const items: unknown[] = await response.json();
  const result = { page, pageSize, total: Number(response.headers.get("content-range")?.split("/")[1] ?? items.length), items };
  return timeline ? studentTimelineSchema.parse(result) : studentFollowupsSchema.parse(result);
}
