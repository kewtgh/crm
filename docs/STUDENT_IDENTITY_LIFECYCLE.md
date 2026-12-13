# Student identity and recovery

Migration `202612030147_student_identity_lifecycle.sql` applies through the normal Bash release.
It installs lifecycle and access checks. It makes no automatic changes to existing business rows.

## Academic evidence · migration 154

[Academic development](ACADEMIC_DEVELOPMENT.md) counts distinct assessment sittings in identity evidence, including results recorded without an Enrollment. Normal archive and restore preserve revisions. Reads and receipt replays require current authority over the live subject and applicable links. Approved privacy export includes assessment versions, Goal measures and review provenance. Privacy erasure also covers stand-alone results on a retained, redacted Student. Graduation and the end of a placement have no erasure effect.

## Normal operations

A Student is an independently created education record linked to a Contact in the same workspace.
Contact classification and family roles describe relationships. A Student profile is available when
its identity has not been revoked, its profile is outside the recycle bin, and the viewer has access
to its active Contact. Alumni remain visible in authorized directories and historical views. New
annual progression requires active placement in the source year. Manual batch edits and apply check
the subject and saved placement version inside the transaction. Archived or revoked subjects in
historical batches retain their outcomes. Their names appear only to authorized viewers and have no
detail links. Invalid pending items cannot apply a placement change.

The recycle bin uses existing recovery permissions and timestamps. Restore a linked Contact before
restoring the Student. Student recovery restores the pre-archive placement status from the audit
event. Older records with no usable status history return as On Leave pending placement review.
Identity revocation is independent of recycling, and restoring a Contact leaves any revocation in place.

## Reviewing a reported historical error

Use an authenticated `SUPER_ADMIN` session at AAL2. Obtain the exact Contact or Student ID from an
authorized report, record or recovery context. Run the GET through the authenticated application.
Inspect only the record under review and use an internal case reference for any decision.

```text
GET /api/education?resource=studentIdentityReview&contactId=CONTACT_UUID
GET /api/education?resource=studentIdentityReview&id=STUDENT_UUID
```

- `CONTACT_ONLY` means there is no Student profile. If a source record confirms an incorrect Contact
  classification, correct it through the normal Contact editor. Contact classification alone is
  insufficient evidence of a miscreated profile.
- `STUDENT_EVIDENCE_PRESENT` means academic records exist. `BUSINESS_REVIEW_REQUIRED` indicates
  enrollment, admissions, support, pathway, or applied progression evidence. Review the canonical
  records, including contractual and financial facts attached to enrollment, before any correction.
- `IDENTITY_UNCONFIRMED` means the inspected evidence did not establish identity. Absence of records
  never establishes an error. Check the original form, import, or audit receipt. The response also
  reports guardian links and pending items. Guardian links require review before revocation.
- `REVOKED` reflects a previously approved decision. `contactArchived` and `studentArchived` report
  the separate recovery states.

After independently confirming that the specified profile was created in error, submit the normal
authenticated JSON command with the current `updatedAt` value. The app requires its normal same-origin
mutation protection. Replace the example placeholders with values from the single reviewed record.

```json
{
  "operation": "reviewStudentIdentity",
  "studentId": "STUDENT_UUID",
  "expectedUpdatedAt": "TIMESTAMP_FROM_REVIEW",
  "disposition": "REVOKE",
  "reviewReference": "INTERNAL-REVIEW-REFERENCE"
}
```

The endpoint is `POST /api/education`. The command locks the Student, rejects conflicting versions
and guarded business references, and records the reviewer and evidence reference. It keeps the
Contact and progression history. Use `REINSTATE` with a fresh review timestamp and a new approval
reference to reverse the decision. If prior progression has written an incorrect placement, use
the academic correction flow only after identifying the affected record and correct placement. Review
the original batch and resulting academic records first. An applied batch is never rewritten.

In **Students → Academic**, authorized staff create or correct individual school placements with
their effective dates. A correction requires a reference and the visible row revision. Leave,
withdrawal, transfer out and graduation explicitly record the end date for that episode. Resume
study by creating a new current placement. The older leave record keeps its dates and audit trail.
Current records visible on the Student profile come from their own educational placements.

Annual progression changes the verified roster placement. It also carries forward a single current
academic record when the source year and grade match and the placement has begun. If several
eligible school records exist, the roster advances and every school record is retained for separate
review. With no matching record, the generated progression record has no school. An archived record
or future plan supplies no school to the new academic year. Prior batches and pre-existing business
data are preserved when migration 153 is applied.

For a manual review, the following can run from the browser console on the signed-in CRM origin.
Start with the read-only request. Review the evidence before issuing the separate POST.

```js
const studentId = "STUDENT_UUID";
const url = new URL("/api/education", location.origin);
url.search = new URLSearchParams({ resource: "studentIdentityReview", id: studentId });
const result = await fetch(url, { cache: "no-store" });
if (!result.ok) throw new Error(`Review returned ${result.status}`);
const { item: review } = await result.json();
console.table(review.evidence);
```

```js
const csrf = document.cookie.match(/(?:^|;\s*)crm_csrf=([^;]+)/)?.[1];
if (!csrf || review.studentId !== studentId) throw new Error("Reload the authorized review");
const response = await fetch("/api/education", {
  method: "POST",
  headers: { "content-type": "application/json", "x-csrf-token": decodeURIComponent(csrf) },
  body: JSON.stringify({
    operation: "reviewStudentIdentity",
    studentId,
    expectedUpdatedAt: review.updatedAt,
    disposition: "REVOKE",
    reviewReference: "INTERNAL-REVIEW-REFERENCE",
  }),
});
const outcome = await response.json();
if (!response.ok) throw new Error(outcome.code);
console.info(outcome.item.classification);
```

Use only opaque case references in the command. Keep reviewed customer records and evidence in the
administrator's secure records system.

## Production release

After the signed-off candidate has been published for the deployment host, confirm the release SHA
and run the existing production command in the approved release window.

```bash
sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh
sudo -Hu lumina-crm bash /opt/lumina-crm/source/deploy/production.sh status
```

Confirm the accepted version and migration 147. Then check representative active and archived records
with an authorized administrator account before undertaking an individual data correction. Use the
existing release recovery procedure for any deployment interruption. The ordinary release keeps its
existing backup and schema verification requirements.
