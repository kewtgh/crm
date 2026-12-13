# Student lifecycle actions · v3.55.0

## Daily workflow

Open **Action Center → Student actions**. The default entry selects **My work**. **My team** includes the actor and active peers sharing a current membership in an active CRM team, intersected with the actor's visible records. **All accessible** includes unassigned work. Use the responsibility filter to triage missing or unavailable owners. A handover identifies both the receiving person and the accountable Case owner. Acceptance does not reassign the Case.

Date and attention filters combine with student, responsible person, school, product, cohort and one or more source types. The URL holds the applied filters and page. Returning from a source rereads the scope. Student 360 uses the same query with one student, all accessible work and six rows. Its timeline still uses the event history. The general Action Center retains its independent workstreams, approvals and governance signals. Neither Management Intelligence nor employee or student ratings are computed from this list.

The previous student list exposed only a single next date per progress record and a few other signals. It could neither identify each transfer checkpoint nor distinguish a completed task from an outstanding confirmation. Migration 157 leaves the 152 view available for compatibility. Both product entry points now use `student_lifecycle_actions` under the caller's existing RLS.

## Authoritative sources

| Source | Trigger and action | Resolution |
| --- | --- | --- |
| School application | A draft in preparation has a deadline, or a submitted application is awaiting a decision. A transfer target uses its actual application and Enrollment. | Record the decision or change the application in Admissions. |
| Admission milestone | Outstanding supplementary materials with a recorded deadline or schedule, or explicitly undated. | Open the exact enrollment milestone. |
| Visa attempt | The existing schedule supplies next contact, appointment preparation and validity checks. A result without matching confirmation or changed evidence calls for review. Additional materials without a follow-up date are visible. | Review the individual attempt and evidence. Issuance requires its own confirmation. |
| Entry and transfer | The existing schedule supplies entry follow-up, transfer follow-up and configured preparation checkpoints. The last node covers destination confirmation. An entry past plan needs verification. A transfer past its expected date with no matching node also needs verification. | Use the tracking record, linked application and actual destination entry. A provisional estimate creates no dated transfer checkpoint. |
| Assessment and goal | Explicitly planned assessment, active or planned goal, due goal without a current manual evaluation, or changed baseline or evaluation evidence. | Open the assessment or the Case goal. Correct or assess explicitly. An earlier academic review using an outdated version links to its original feedback. A new review or manual evaluation of the current version for the same Case, goal and assessment clears that notice. |
| Support | Case review date, open support issue, active measure, or completed intervention without a recorded effect. | Follow up, record observations, revise the plan or review the effect in the Case. Free text is never parsed as a due date. |
| Handover | Visible request without withdrawal or acceptance. Access to both cases is required for inter-stage handovers. | Only the authorized recipient accepts. The existing withdrawal and revision rules apply. |
| Progression | The latest applied batch for the student's current source year recorded a mapping or version failure. | Review the student's academic history and the progression batch. Parallel schools, planned study and missing school names alone do not trigger an exception. |
| Independent task | Visible open student work with no matching active signal, including tasks after a visit or a prior review cycle. | Complete the actual Task. Opening a Case never grants a Task. |

## Identity, responsibility and dates

The key combines workspace, source type, source ID and work cycle. Application preparation and decision, different visa attempts, goals, Case review dates and configured transfer checkpoints retain separate identities. The worker owns `tracking_id + checkpoint`, including its stable relationship across a date change. A Case review uses its explicit review day. A moved review leaves previous open work independently visible. General Case tasks with no cycle stay independent.

Use the exact progress link, service intervention or goal link, or the explicit manual reference. A task linked to both an intervention and a goal appears under the intervention first. Multiple authorized tasks count once each and are browsable in groups of five per action. The action counts once, regardless of tasks, reminders or unread notices. An unmatched open task keeps its own ID. Historical titles, owners and dates never cause automatic matching. A finished task cannot confirm entry, resolve a support issue, acknowledge a handover or mark a goal achieved.

A paused or terminal Case loses its ordinary review schedule. The latest transition's KEEP decisions retain open items. DEFER suppresses those items here. Existing independent CRM tasks and reminders continue under their own contracts. Reopening recomputes eligibility. Inactive assignees require review. The original owner and completed work remain intact.

Business dates remain dates. Task and milestone instants use the workspace timezone for filtering, and the viewer's preferences for display. Scheduled attention and the underlying event date may differ. Today and the next 7 or 30 calendar days include today and the named end day. A date-only item becomes overdue the following business day. An instant is overdue after its timestamp. A match on the source or any visible open task qualifies the row. Counts are calculated over these rows, before pagination. Sort by overdue first, earliest actionable day, confirmation first on ties and stable identity. Task priority remains independent.

## Writes and lifecycle

Reading never creates or changes work. Staff use the existing Student Service command to create goal or intervention tasks. For a scheduled Case review, the wrapper calls the same command and adds the exact cycle. For applications, supplementary materials and planned assessments it calls the CRM contact task command after checking the actor, live student, source revision, recipient and scope. `student_action_task_refs` holds only this missing relationship. Its creation, receipt and task commit together. Progress scheduling remains exclusively with the existing worker. No historical work is generated on upgrade.

The source must be visible independently of the Task. Task reads, completion including receipt replay, workspace views, dashboard task counts and dispatch recheck the student subject. Real reminders and notifications remain recipient-scoped. A failed projection returns an error and retry option, with no synthetic zero counts. Restricted records are omitted and hidden subjects use the same unavailable response as missing subjects. The scoped privacy worker exports explicit references and erasure removes dispatch and receipt context. Recycle and identity restoration re-evaluate live facts.

## Limits

The list does not infer a review appointment from a check-in note, a visa problem from missing records, an intervention's effectiveness from completion, or a target school from a name. It does not infer task links for old entries. Active membership is a routing hint. The source command rechecks edit authority and reassignment at submission. Permissions, missing evidence and stale revisions can prevent a proposed change. Review decisions are owned by the respective domains. See [the lifecycle roadmap](STUDENT_LIFECYCLE_V4.md) for candidate evidence.

## 家长报告反馈

学生行动中心的反馈入口打开[报告工作区](STUDENT_REPORTS.md)的待处理筛选。管理人员处理后如需继续跟进，可在同一事务建立一条正式学生任务。其身份、统计、提醒和完成由原 Task 合同决定。Migration 159 在 student_action_task_sources 中使用 REPORT 来源，仅当任务、报告和接收反馈同时可读时提供返回入口。未处理的反馈按报告筛选，不单独计入正式任务数。
