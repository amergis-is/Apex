# Implementation Plan: Request a Product (V1)

Source spec: `design-docs/request-a-product.md`

## Overview

Build a Request a Product workflow in Apex. A requester submits a questionnaire and files. Apex evaluates the request with the existing Product Intake Evaluation skill, drafts a proposal, and a Platform Admin reviews and sends it. The requester accepts or asks for changes. For an accepted proposal that needs a new project, a Platform Admin creates a private Azure DevOps (ADO) project and adds members. Acceptance does not approve funding.

## Architecture Decisions

- **Vertical slices.** Each phase delivers one working path: intake, evaluation, agreement, provisioning. Each slice ships its schema, service, route, UI, and tests together.
- **Pure transition logic first.** Status and version rules live in a pure module with no database or network calls. Jest tests cover the transition table (UT-03) before routes use it.
- **Server-side authority.** Actor identity comes from the server session. Platform Admin checks reuse the pattern in `src/server/routes/platformAdmin.ts`. Request-body actor fields are ignored.
- **Versioned proposals.** Each sent version is immutable. Acceptance names a `proposalVersionId`. The server compares it with the active version inside a transaction (AGR-03, AGR-04).
- **Provisioning is an operation record.** The ADO create and membership steps store progress in a row. Retries resume the recorded project ID. No database transaction stays open during an ADO call.
- **ADO behind an adapter.** Project creation and membership calls live in a new server-side adapter. The existing `azureDevOps.ts` work-item client is not reused for organization-level calls.
- **Evaluation via existing skill.** The evaluation uses the existing `product-intake-evaluation` skill contract. The proposal artifact extends its output without changing the verdict enums.
- **Stubs at the service boundary.** Jest and Playwright stub the AI and ADO adapters. No live credentials or deployed environments are used.
- **Scope discipline.** No changes to `package.json`, `vite.config.ts`, `src/server/index.ts`, auth routes, or CI files without explicit approval (see `.cursor/rules/scope-discipline.mdc`).

## Task List

See `tasks/todo.md` for the ordered task list with acceptance criteria and verification steps.

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| ADO organization-level project creation and membership permissions are unknown | High | Build the adapter with mocks first. Verify the service identity and permissions before enabling live use (Task 14 gate). |
| E2E mode suppresses the product evaluation scheduler | Medium | Use a deterministic seeded result in E2E. Verify the queue and model invocation separately with a scratch database and a mocked provider. |
| Model data-handling rules may block file text from reaching the AI | Medium | Implement the omission path in Task 8. Show manual review when AI processing is not allowed. |
| Concurrent send, accept, and provision requests race | High | Use a database transaction with a version check and a unique constraint on the provisioning operation (Task 12, Task 15). Add IT-01 race tests. |
| File storage on app instances loses data in cloud | High | Use the existing private durable storage path. Do not write to local disk (see `.cursor/rules/pre-deployment-cloud.mdc`). |
| Table width or migration drift | Medium | Run `schemaTableWidth.test.ts` after Task 1. Keep `schema.ts` in sync with each migration. |
| Codemap drift | Low | Update `.cursor/CODEMAP.md` when adding `src/` folders or moving paths (Task 18). |

## Open Questions

1. **Evaluation execution path.**
   - **Decided:** Use Claude Haiku 4.5 on Amazon Bedrock for evaluations and AI edit suggestions. Use the evaluation and suggestion rows as job queues. Neither task needs repository access. Keep V2 only to collect prior results.
2. **ADO target.** Which Azure DevOps organization, process template, and service identity should create projects? Who holds the required organization permissions?
   - **Decided:** The organization in `ADO_ORG`, with a separate `ADO_PROVISIONING_PAT`. Provisioning stays off unless `ADO_PROVISIONING_ENABLED=true` and `ADO_PROVISIONING_PROCESS_TEMPLATE_ID` are set. Members join `ADO_PROVISIONING_MEMBER_GROUP` (default Contributors). Members are matched through Member Entitlements, so nobody is invited.
   - **Still needed:** A person confirms the PAT's organization permissions and the process template before anyone turns the flag on.
3. **Model data eligibility.** Which AI model settings allow customer, candidate, or internal file text? Does a Platform Admin need to confirm this per request?
   - **Decided:** Inspect files locally. Wait for a Platform Admin to approve the submitted files for evaluations and AI edits. Evaluating without attachments withdraws approval. Resolve quotes by passage ID and flag missing references for admin review. Regulated requests stay manual.
   - **Decided:** Requests marked `regulated` are never sent to the AI. The run ends with error category `ai-not-allowed`, and the admin reviews by hand.
4. **File storage container.** Should files use the existing `apexWorkItemAttachments` storage pattern, or a new private container? Confirm before Task 4.
   - **Decided:** Files go under `resolveDataRoot()`, the same durable root as other attachments.
5. **Notifications.** Use the in-app notification service only, or also Teams? The spec assumes in-app.
   - **Decided:** In-app notifications only.
6. **Changelog.** Should Task 18 include a `public/CHANGELOG.json` entry through the `update-changelog` skill?
   - **Decided:** Yes. Version 1.45.0, with a migration that syncs `current_changelog_version`.
7. **Decline path.** The spec allows an admin to decline before acceptance. Should a declined request be reopenable in V1?
   - **Decided:** No. A declined request stays closed in V1. The requester submits a new request.

### Implementation decisions

- **Stalled provisioning.** An in-flight operation with no update for 5 minutes shows a Resume action. A Platform Admin resumes it by hand. The server does not resume operations on startup, because a resume can call ADO and needs a person to start it.
- **Open draft in the URL.** The open draft is kept in `?draft=<id>`, like `?request=<id>`. The app shell can remount the page during startup, and local state alone lost the new draft.

## Follow-up: Simplify intake and the decision review

1. Show requesters what evidence helps and who can provide it. Require neither attachments nor a template.
2. Show what the submitted answers and files cover before the first AI run. Keep approval, clarification, and decline in the same review. Check readiness without a model call.
3. Lead the saved decision and private comparison with the next action. Use verified source labels in place of internal IDs wherever a match exists. Keep evidence, estimates, and technical details available on demand.
4. Report weighted fit from approved workbook rows only. Keep missing scores separate from verified zero scores. Do not mix workbook scores with cost and schedule comparisons.

Keep the current approval and data-handling rules. Preserve saved reviews and revisions without a migration or a required rerun. See Tasks 19–21 for checks.

## Follow-up: Preserve clarification for sparse intake

Accept an undecided hosting choice and empty findings when the evaluation asks for clarification. Keep the existing checks for other verdicts. Name the validation rule for rejected results without logging model text. See Task 22. Task 26 replaces the single-call approach.

## Follow-up: Keep assessments with no findings

The next live failure showed that Bedrock can return no requirements with a verdict other than clarification. Accept empty requirements and risk lists for any verdict. Show the gaps to the admin. Keep the proposal checks and the manual send step. See Task 23.

## Follow-up: Keep the assessment when details are missing

The retry passed the requirements check but stopped at the technical approach. Treat the business case, technical approach, alternatives, delivery plan, and financial analysis as supplemental. Keep the decision summary and rationale required. Show missing details in the admin view and keep proposal checks separate. See Task 24.

Use the compact proposal schema for a proposal-only retry. A live test showed that Bedrock rejects the full schema for that call. Expand compact rows and validate the same full proposal before saving.

## Follow-up: Keep departmental solutions outside Apex

Use Apex for intake and delivery coordination. Compare departmental solutions by workflow fit, ownership, and cost. Exclude the Apex application from all AI recommendations. Keep older evaluations readable and do not offer their Apex feature lane for new evaluations. See Task 25.

## Follow-up: Separate assessment from drafting

Bedrock accepts strict rating and draft schemas separately. It rejects the combined schema. Replace the single-call approach with one call per required stage after admin approval.

Save the checked assessment before drafting. Do not retry either stage automatically. Ask for clarification without generating a draft. Keep a valid core draft when optional detail checks fail. See Task 26.

## Follow-up: Advise before asking for clarification

Give a provisional recommendation when the workflow or outcome is known. Compare cost or process improvements on the current platform with viable replacements. Name the best first test and what changes the recommendation. Treat leadership approval as a later decision, not an input the evaluator needs. See Task 27.

## Follow-up: Draft a scorecard from the submitted evidence

For complex requests, use the existing assessment call to propose a requirements scorecard from approved files. Cite each requirement and option finding. Keep unverified fit distinct from gaps and verified workbook scores. Show the draft only to reviewers in the decision canvas. See Task 28.

## Follow-up: Put assessment decisions in the skill

Keep decision rules and examples in the product intake skill. Keep the Bedrock response contract, citation checks and existing rendering in code. Preserve the separate assessment and proposal calls. See Task 29.

## Follow-up: Replace the fit matrix with a requirements roadmap

Use the skill to identify useful phases and checks from the submitted evidence. Use the existing coverage data in one private requirements view. Keep the recommendation separate and show verified workbook scores under evidence only. See Task 30.
