import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

const urls = [process.env.DATABASE_ADMIN_URL, process.env.DATABASE_URL].map(value => new URL(value));
for (const url of urls) {
  assert.equal(url.hostname, "127.0.0.1");
  assert.match(url.pathname, /^\/lumina_student_progress_qa(?:_final)?$/);
  assert.equal(url.port, urls[0].port);
}
assert.equal(urls[1].username, "crm_app");
const [admin, app] = urls.map(url => new pg.Client({ connectionString: url.href, statement_timeout: 10000 }));
const row = async (connection, sql, args = []) => (await connection.query(sql, args)).rows[0];
const id = async (connection, sql, args) => (await row(connection, sql, args)).id;
const key = randomUUID().slice(0, 8);
const workspace = randomUUID();
const owner = randomUUID();
const fromYear = "2040-2041", nextYear = "2041-2042";

try {
  await Promise.all([admin.connect(), app.connect()]);
  await admin.query("insert into public.workspaces(id,slug,name) values($1,$2,'Fictional placement workspace')", [workspace, `placements-${key}`]);
  await admin.query("insert into app_auth.accounts(id,email,username) values($1,$2,$3)", [owner, `${owner}@example.test`, `placement-${key}`]);
  await admin.query("insert into public.workspace_memberships(workspace_id,user_id,role) values($1,$2,'SUPER_ADMIN')", [workspace, owner]);
  await app.query("select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal','aal2',false)", [owner, workspace]);
  const school = name => id(admin, `insert into public.organizations(workspace_id,owner_id,created_by,name_en,name_zh)
    values($1,$2,$2,$3,$3) returning id`, [workspace, owner, name]);
  const firstSchool = await school("Fictional Valley Academy");
  const otherSchool = await school("Fictional Meadow Conservatory");
  const student = async name => {
    const contact = await id(admin, `insert into public.contacts(workspace_id,owner_id,created_by,name_en,name_zh)
      values($1,$2,$2,$3,$3) returning id`, [workspace, owner, name]);
    return id(admin, `insert into public.students(workspace_id,owner_id,created_by,person_id,current_grade,academic_year)
      values($1,$2,$2,$3,'G5',$4) returning id`, [workspace, owner, contact, fromYear]);
  };
  const unambiguous = await student("Fictional multiple stages");
  const parallel = await student("Fictional parallel schools");
  const planned = await student("Fictional planned school");
  const placement = (subject, target, grade, status = "CURRENT") => id(admin, `insert into public.student_academic_records(
      workspace_id,student_id,school_id,curriculum,grade,academic_year,valid_from,status,created_by)
    values($1,$2,$3,'Synthetic curriculum',$4,$5,current_date-10,$6,$7) returning id`, [workspace, subject, target, grade, fromYear, status, owner]);
  const source = await placement(unambiguous, firstSchool, "G5");
  const unrelated = await placement(unambiguous, otherSchool, "G3");
  const sameGrade = [await placement(parallel, firstSchool, "G5"), await placement(parallel, otherSchool, "G5")];
  await placement(planned, otherSchool, "G5", "PLANNED");
  const batch = await id(app, "select (public.preview_student_progression($1,$2,$3)).id", [fromYear, nextYear, randomUUID()]);
  const receipt = randomUUID();
  assert.equal((await row(app, "select (public.apply_student_progression($1,$2)).status", [batch, receipt])).status, "APPLIED");
  const academic = record => row(admin, "select status,school_id,valid_to::text from public.student_academic_records where id=$1", [record]);

  if (process.env.QA_ACADEMIC_BASELINE === "1") {
    for (const record of [unrelated, ...sameGrade]) assert.equal((await academic(record)).status, "COMPLETED");
    assert.equal((await row(admin, "select school_id from public.student_academic_records where student_id=$1 and progression_batch_id=$2", [planned, batch])).school_id, otherSchool);
    console.log("[academics] Baseline reproduced: batch closes unrelated and parallel placements and copies a school from a planned record.");
  } else {
    assert.equal((await academic(source)).status, "COMPLETED");
    for (const record of [unrelated, ...sameGrade]) assert.deepEqual(await academic(record), {
      status: "CURRENT", school_id: record === sameGrade[0] ? firstSchool : otherSchool, valid_to: null,
    });
    assert.equal((await row(admin, "select academic_year from public.students where id=$1", [parallel])).academic_year, nextYear);
    assert.equal((await row(admin, "select error_code from public.progression_batch_items where batch_id=$1 and student_id=$2", [batch, parallel])).error_code,
      "PARALLEL_PLACEMENTS_PRESERVED");
    assert.equal((await row(admin, "select count(*)::int as total from public.student_academic_records where student_id=$1 and progression_batch_id=$2", [parallel, batch])).total, 0);
    assert.equal((await row(admin, "select school_id from public.student_academic_records where student_id=$1 and progression_batch_id=$2", [planned, batch])).school_id, null);
    assert.equal((await row(app, "select (public.apply_student_progression($1,$2)).status", [batch, receipt])).status, "APPLIED");
    assert.equal((await row(admin, "select count(*)::int as total from public.student_academic_records where student_id=$1 and progression_batch_id=$2", [unambiguous, batch])).total, 1);
    console.log("[academics] PASS parallel placements retained, exact source advanced, plan not copied, replay stable.");

    const placementId = randomUUID(), createKey = randomUUID();
    const data = { school_id: firstSchool, curriculum: "Synthetic pathway", grade: "G7", academic_year: nextYear,
      valid_from: "2024-09-01", valid_to: null, status: "CURRENT" };
    const save = (revision, payload, reference, requestKey, subject = unambiguous) => row(app,
      "select public.save_student_academic_placement($1,$2,$3,$4,$5,$6) as item", [subject, placementId, revision, payload, reference, requestKey]);
    assert.deepEqual((await save(null, data, null, createKey)).item, { id: placementId, revision: 1 });
    assert.deepEqual((await save(null, data, null, createKey)).item, { id: placementId, revision: 1 });
    const leave = { ...data, valid_to: "2025-01-31", status: "ON_LEAVE" };
    await assert.rejects(save(1, { ...leave, valid_to: null }, "QA-LEAVE-EVIDENCE", randomUUID()), /ACADEMIC_PLACEMENT_INVALID/);
    const changed = await save(1, leave, "QA-LEAVE-EVIDENCE", randomUUID());
    assert.equal(changed.item.revision, 2);
    await assert.rejects(save(1, data, "QA-STALE", randomUUID()), /RECORD_CONFLICT/);
    await assert.rejects(save(2, data, "QA-WRONG-SUBJECT", randomUUID(), planned), /ACADEMIC_PLACEMENT_NOT_FOUND/);
    assert.deepEqual(await academic(placementId), { status: "ON_LEAVE", school_id: firstSchool, valid_to: "2025-01-31" });
    assert.equal((await row(admin, "select current_grade from public.students where id=$1", [unambiguous])).current_grade, "G6");
    await row(app, "select public.archive_business_record('ACADEMIC_RECORD',$1,2,null,$2)", [placementId, randomUUID()]);
    assert.equal((await row(app, "select count(*)::int as total from public.student_academic_records where id=$1", [placementId])).total, 0);
    const archived = await row(admin, "select archived_at::text from public.student_academic_records where id=$1", [placementId]);
    await row(app, "select public.restore_recycle_record_command('workspace','ACADEMIC_RECORD',$1,$2,$3)", [placementId, archived.archived_at, randomUUID()]);
    assert.equal((await academic(placementId)).status, "ON_LEAVE");
    assert.equal((await row(admin, "select revision from public.student_academic_records where id=$1", [placementId])).revision, 4);
    assert.equal((await row(admin, `select count(*)::int as total from public.audit_events where entity_id=$1
      and action in ('ACADEMIC_PLACEMENT_CREATED','ACADEMIC_PLACEMENT_UPDATED')`, [placementId])).total, 2);
    console.log("[academics] PASS placement receipt replay, required end date, stale and wrong-subject writes, exact date, audit, recycle and restore.");
  }
} finally {
  await Promise.allSettled([app.end(), admin.end()]);
}
