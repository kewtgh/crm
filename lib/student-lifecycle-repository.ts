import { databaseJson, databaseRequest } from "./db/gateway";
import {studentActions} from "./student-action-repository";
import { studentTimelineSchema } from "./student-lifecycle-contract";

export async function studentLifecyclePage(studentId: string, page: number, timeline: boolean) {
  if(!timeline)return studentActions({student:studentId,page},true);
  const visible = await databaseJson<{ id: string }[]>(`/db/table/students?select=id&id=eq.${studentId}&limit=1`);
  if (!visible.length) return null;

  const pageSize = 12;
  const view = "student_lifecycle_events";
  const order = "event_on.desc,event_kind.asc,source_id.asc";
  const params = new URLSearchParams({ student_id: `eq.${studentId}`, order });
  const response = await databaseRequest(`/db/table/${view}?${params}`, {
    dateOnly: true,
    headers: { Prefer: "count=exact", Range: `${(page - 1) * pageSize}-${page * pageSize - 1}` },
  });
  const items: unknown[] = await response.json();
  const result = { page, pageSize, total: Number(response.headers.get("content-range")?.split("/")[1] ?? items.length), items };
  return studentTimelineSchema.parse(result);
}
