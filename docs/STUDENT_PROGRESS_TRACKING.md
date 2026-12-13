# Student progress tracking

## Action Center · v3.55.0

[Student actions](STUDENT_LIFECYCLE_ACTIONS.md) uses the same reminder schedule and exact tracking ID and checkpoint as the Worker. The schedule now executes under its caller. The Worker retains its existing rights. A staff member must be able to read both the tracking record and the task to see the link. The date shown for advance action can precede the actual appointment or validity end. Correcting dates preserves the completed task and its owner. A linked task can lead back to the exact episode. Recycle, withdrawal and changes of access are rechecked before dispatch.


Open **Students → Progress tracking** for the follow-up queue and transfer policies. On an individual
Student, open **Progress tracking** to add or review a visa attempt, school entry or transfer. Each
record links to its Enrollment and any selected school Application. The queue links to the exact
record and can filter by phase, school, product, cohort, owner and follow-up dates.
The student overview links to these records from its follow-ups and education timeline. Editors search
and page through authorized program enrollments, school applications, entry episodes and visa nodes.
Visa node search accepts the recorded sequence number or external reference. The current enrollment,
application and node type define the search scope. See the [Student Lifecycle architecture](STUDENT_LIFECYCLE_V4.md).

## Continue a journey · v3.53.0

Open **Continue this journey** on an Enrollment or Application. The list shows authorized records for that exact relationship, including transfers targeting the Application from another Enrollment. The Application fixes the school context for a new visa attempt or school entry. Review an existing entry before opening another. Independent attempts, other programs and later attendance remain available from the student's own tracking view.

1. **Visa evidence.** In the attempt, choose a submission, appointment or result by sequence or external reference. **Create milestone** and **Review or edit** open the Admissions editor over the current draft. Save the node, check its new revision and details, then save the attempt. Closing the attempt leaves the separately saved node in Admissions. On the milestone, expand **Linked visa attempts** to return to an explicitly linked record. An empty list cannot establish an attempt. A new application clears incompatible selections. Save that context change before editing nodes on an existing attempt.
2. **School entry.** Confirm actual presence with a date and reference. To associate an existing placement, edit that confirmed entry and select **Entry placement**. Verify school, curriculum, year and episode manually. Historical completed episodes can be selected. Planned, cancelled and archived records cannot. The link opens the selected segment on the student. Use **Student Success** for the entry's Enrollment or open its existing authorized Case directly.
3. **Transfer.** Choose **Plan transfer from this entry**. The source is fixed. Review the effective Product or Cohort policy and the individual months and checkpoints. An existing active or completed plan opens directly. A manual plan can leave its target undecided. Select another eligible Application or use **Create target application**, checking the destination Enrollment before saving. The Application is saved separately. Save the plan to record the target change. The previous Application retains its decision and status.
4. **Destination.** From a selected Application use its existing entry, or record actual entry and evidence in the nested editor. Review the returned entry before saving the transfer. A confirmed destination at a different school establishes completion. Enter the original departure separately when verified. Correct completed links with a new reason in Notes. A correction cannot reverse the order of the attendance episodes.

## Business records

- A visa attempt groups existing Admissions submission, appointment and result milestones from the
  same Enrollment and optional Application. Use either the attempt's nested editor or the Enrollment's Admissions tab
  to record these nodes. Link the selected evidence to the corresponding attempt. A completed result node requires a structured result
  to show a decision. Visa issuance and validity are separately recorded. The reviewer confirms
  the linked result with a short internal reference. Editing its evidence calls for reconfirmation.
  Another application or renewal receives its own attempt.
- Actual school entry records the school, program, planned date, owner and follow-up. The linked
  Application retains its own admissions decision. Flight, arrival and orientation milestones
  appear as supporting facts. **Confirm actual entry** records the attendance date, reviewer and
  confirmation reference. An offer, completed payment or CRM Enrollment does not confirm attendance.
- A transfer links a starting attendance episode to its target Application and, when available,
  the confirmed destination attendance. Applications supply application progress and offer facts.
  The destination's confirmed attendance supplies transfer completion. Dates and completion of
  CRM tasks leave each school's attendance history intact. The legacy Student Pathway describes
  educational intent and remains available from Enrollment and Applications on the Student.
  It has no source or destination attendance and does not establish a transfer.

## Transfer and follow-up

Administrators can enable tracking for a Product or override it for a Cohort. An explicit Cohort
policy takes precedence, including when disabled. A policy starts at **24 calendar months** and
reminder checkpoints of **180, 90, 30 and 0 days** before the expected date. The signed-in user
confirms actual entry and can accept the default to open a transfer. An individual plan can set
different months and checkpoints or an explicit expected date. A calculated plan based only on
planned entry is marked tentative and waits for confirmed dates before dispatching the standard
checkpoints. An explicit follow-up remains available.

The existing reminder worker schedules CRM tasks at 09:00 in the workspace timezone. Visa
appointment and expiry lead time is configurable per attempt. Use the next follow-up date for
outstanding material, visa review, and entry confirmations. Transfer checkpoints have stable task
identities. Date and owner changes reconcile unfinished tasks. Completed tasks retain their
original values. Deferred or cancelled transfers suspend automatic checkpoints. Archiving a
Student, Contact or Enrollment suspends unfinished reminders. A restore reevaluates current
dates, authorization and assignments before work resumes.

## Existing records and privacy

Migration 148 changes no historical data and generates no tasks by itself. Use **Eligible
enrollments to review** to inspect existing enrollments for configured programs. Confirm the
applicable attendance details before starting tracking. Records remain subject to the existing
Student identity, Enrollment, Application and owner access boundaries. Privacy export includes
tracking and history for the scoped Student. Enrollment privacy deletion cascades to tracking and
generated reminder tasks. Enter a brief internal reference and keep personal documents in
authorized storage.

## Verification

Use the production-candidate checklist. For the targeted PostgreSQL suite, provision an isolated
PostgreSQL 18.7 development instance and a database named `lumina_student_progress_qa`. Apply
`db:bootstrap` and `db:migrate` with the standard test roles. Set the isolated administrator,
application and worker URLs as `DATABASE_ADMIN_URL`, `DATABASE_URL` and `WORKER_DATABASE_URL`, then
run `npm run test:student-progress:postgres`. It exercises the actual database commands and
reminder script. Use `QA_PHASE=student-progress` with `npm run qa:chromium-1248` against the
validated local build and the isolated database. The browser phase covers geometry in both
languages and performs real API saves, reloads and record-link navigation.
