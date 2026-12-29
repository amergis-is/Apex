import { and, asc, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { qaAdoTestSuites, qaCaseRunFiles, qaCaseRuns } from '../db/schema';
import type {
  QaLabAdoRunPoint,
  QaLabCaseRun,
  QaLabCaseRunState,
  QaLabCaseRunStatus,
  QaLabRecordedStepResult,
  QaLabRunBug,
  QaLabRunOutcome,
  QaLabRunPublishResult,
  QaLabSaveCaseRunRequest,
  QaLabTestCaseStep,
} from '../../shared/types/qaLab';
import {
  AdoTestSuiteConflictError,
  caseRunSteps,
  findAdoSuiteCase,
  listAdoSuiteCases,
  projectAreaPath,
  publishedCasesFrom,
} from './adoTestCaseSuiteService';
import type { AzureDevOpsService } from './azureDevOps';
import { QaCaseNotFoundError } from './qaCaseRegenerationService';

export const MAX_RUN_COMMENT_LENGTH = 4000;
export const MAX_RUN_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_RUN_ATTACHMENTS = 20;
export const MAX_BUG_ASSIGNEE_LENGTH = 256;

/**
 * Reads the optional assignee email a Bug is created with. A missing or blank value means
 * unassigned. Anything that is not text, or is too long, comes back as an `error`.
 */
export function parseBugAssignee(raw: unknown): { assignedTo: string | undefined; error: string | null } {
  if (raw === undefined || raw === null) return { assignedTo: undefined, error: null };
  if (typeof raw !== 'string') return { assignedTo: undefined, error: 'Assignee must be text' };
  const trimmed = raw.trim();
  if (trimmed.length > MAX_BUG_ASSIGNEE_LENGTH) {
    return { assignedTo: undefined, error: `Assignee must be at most ${MAX_BUG_ASSIGNEE_LENGTH} characters` };
  }
  return { assignedTo: trimmed.length > 0 ? trimmed : undefined, error: null };
}

export type QaCaseRunAdo = Pick<
  AzureDevOpsService,
  | 'getTestCaseRunTarget'
  | 'uploadWorkItemAttachment'
  | 'publishManualTestResult'
  | 'createBugWorkItem'
  | 'linkBugToTestResult'
  | 'linkBugToTestCase'
  | 'getTestCaseRunPoint'
  | 'getTestRunProgress'
  | 'resetTestPoints'
>;

const STATUS_READ_CONCURRENCY = 10;

export class QaCaseRunInputError extends Error {}

type RunRow = typeof qaCaseRuns.$inferSelect;

interface RunCase {
  suiteId: string;
  localCaseId: string;
  project: string;
  sourceSnapshot: unknown;
  title: string;
  steps: QaLabTestCaseStep[];
  parentWorkItemId: number | null;
  /** The case's Test Case, once it is in Azure DevOps. */
  ado: { testCaseId: number; url: string; preferred?: { planId: number; suiteId: number } } | null;
}

interface RunUser {
  id: string;
  name: string | null;
}

const fileColumns = {
  id: qaCaseRunFiles.id,
  fileName: qaCaseRunFiles.fileName,
  size: qaCaseRunFiles.size,
  stepOrder: qaCaseRunFiles.stepOrder,
};

export async function getCaseRunState(suiteId: string, localCaseId: string): Promise<QaLabCaseRunState> {
  const runCase = await resolveRunCase(suiteId, localCaseId);
  const [draft, lastPublished] = await Promise.all([findDraft(runCase), findLastPublished(runCase)]);
  return {
    steps: runCase.steps,
    adoTestCase: runCase.ado ? { id: runCase.ado.testCaseId, url: runCase.ado.url } : null,
    draft: draft ? await toRun(draft, runCase.steps) : null,
    changedSteps: draft ? changedStepOrders(draft.stepResults, runCase.steps) : [],
    lastPublished: lastPublished ? await toRun(lastPublished) : null,
  };
}

export async function saveCaseRun(
  suiteId: string,
  localCaseId: string,
  input: QaLabSaveCaseRunRequest,
  user: RunUser,
): Promise<QaLabCaseRun> {
  const runCase = await resolveRunCase(suiteId, localCaseId);
  const values = validateSave(input, runCase.steps);
  const draft = await findOrCreateDraft(runCase, user);
  return toRun(await updateRun(draft.id, values), runCase.steps);
}

export async function addRunAttachment(
  suiteId: string,
  localCaseId: string,
  file: { fileName: string; contentType: string | null; content: Buffer; stepOrder?: number },
  user: RunUser,
): Promise<QaLabCaseRun> {
  if (file.content.length === 0) throw new QaCaseRunInputError('The file is empty');
  if (file.content.length > MAX_RUN_ATTACHMENT_BYTES) {
    throw new QaCaseRunInputError('Attachments can be up to 10 MB');
  }
  const runCase = await resolveRunCase(suiteId, localCaseId);
  if (file.stepOrder !== undefined && !runCase.steps.some((step) => step.order === file.stepOrder)) {
    throw new QaCaseRunInputError(`This case has no step ${file.stepOrder}`);
  }
  const draft = await findOrCreateDraft(runCase, user);
  const files = await listFiles(draft.id);
  if (files.length >= MAX_RUN_ATTACHMENTS) {
    throw new QaCaseRunInputError(`A run can have up to ${MAX_RUN_ATTACHMENTS} attachments`);
  }
  await db.insert(qaCaseRunFiles).values({
    runId: draft.id,
    stepOrder: file.stepOrder ?? null,
    fileName: file.fileName,
    contentType: file.contentType,
    size: file.content.length,
    content: file.content,
  });
  return toRun(await updateRun(draft.id, {}), runCase.steps);
}

/** A file of this case's draft or last published run. */
export async function getRunAttachmentFile(
  suiteId: string,
  localCaseId: string,
  fileId: string,
): Promise<{ fileName: string; contentType: string | null; content: Buffer }> {
  const [file] = await db
    .select({ fileName: qaCaseRunFiles.fileName, contentType: qaCaseRunFiles.contentType, content: qaCaseRunFiles.content })
    .from(qaCaseRunFiles)
    .innerJoin(qaCaseRuns, eq(qaCaseRuns.id, qaCaseRunFiles.runId))
    .where(and(
      eq(qaCaseRunFiles.id, fileId),
      eq(qaCaseRuns.suiteId, suiteId),
      eq(qaCaseRuns.localCaseId, localCaseId),
    ));
  if (!file) throw new QaCaseNotFoundError('Attachment not found');
  return file;
}

export async function removeRunAttachment(suiteId: string, localCaseId: string, fileId: string): Promise<QaLabCaseRun> {
  const runCase = await resolveRunCase(suiteId, localCaseId);
  const draft = await findDraft(runCase);
  if (!draft) throw new QaCaseNotFoundError('This case has no run in progress');
  await db.delete(qaCaseRunFiles).where(and(eq(qaCaseRunFiles.id, fileId), eq(qaCaseRunFiles.runId, draft.id)));
  return toRun(await updateRun(draft.id, {}), runCase.steps);
}

/**
 * Files a Bug in Azure DevOps for the run in progress, or for the last published run when
 * none is. The Bug is a child of the PBI; it is linked to the Test Case now when the case
 * is in Azure DevOps, otherwise when the case is published.
 */
export async function createRunBug(
  suiteId: string,
  localCaseId: string,
  ado: QaCaseRunAdo,
  options: { assignedTo?: unknown } = {},
): Promise<QaLabCaseRun> {
  const { assignedTo, error: assigneeError } = parseBugAssignee(options.assignedTo);
  if (assigneeError) throw new QaCaseRunInputError(assigneeError);
  const runCase = await resolveRunCase(suiteId, localCaseId);
  const run = (await findDraft(runCase)) ?? (await findLastPublished(runCase));
  if (!run) throw new QaCaseRunInputError('Record a failed result before filing a Bug');
  const stepResults = run.status === 'draft' ? currentStepResults(run.stepResults, runCase.steps) : run.stepResults;
  const failure = describeFailure({ ...run, stepResults });
  if (!failure) {
    throw new QaCaseRunInputError('Mark the case or a step Failed and add a comment before filing a Bug');
  }
  if (runCase.parentWorkItemId === null) {
    throw new QaCaseRunInputError('This case has no PBI to file the Bug under');
  }

  const title = `Failed: ${runCase.title}`.slice(0, 255);
  const files = await uploadRunFiles(run.id, ado);
  const created = await ado.createBugWorkItem({
    title,
    reproStepsHtml: buildReproStepsHtml(
      { title: runCase.title, adoTestCaseId: runCase.ado?.testCaseId ?? null, adoTestCaseUrl: runCase.ado?.url ?? null },
      run.comment,
      failure,
    ),
    parentId: runCase.parentWorkItemId,
    ...(runCase.ado ? { testCaseId: runCase.ado.testCaseId } : {}),
    areaPath: projectAreaPath(runCase.project, runCase.sourceSnapshot),
    ...(assignedTo ? { assignedTo } : {}),
    attachments: files,
  });
  if (run.adoRunId !== null && run.adoResultId !== null) {
    await ado.linkBugToTestResult(created.id, run.adoRunId, run.adoResultId);
  }
  const bug: QaLabRunBug = { id: created.id, url: created.url, title, linkedToTestCase: runCase.ado !== null };
  return toRun(await updateRun(run.id, { bugs: [...run.bugs, bug] }), runCase.steps);
}

/**
 * The run status of every case in the suite. A case with a Test Case reads it from Azure
 * DevOps; any other case reads it from the results saved in Apex.
 */
export async function listSuiteRunStatuses(
  suiteId: string,
  ado: Pick<QaCaseRunAdo, 'getTestCaseRunPoint'>,
): Promise<QaLabCaseRunStatus[]> {
  const [runCaseMap, unsent] = await Promise.all([resolveSuiteRunCases(suiteId), listUnsentDrafts(suiteId)]);
  const runCases = [...runCaseMap.values()];
  const statuses: QaLabCaseRunStatus[] = [];
  for (let start = 0; start < runCases.length; start += STATUS_READ_CONCURRENCY) {
    const batch = await Promise.all(runCases.slice(start, start + STATUS_READ_CONCURRENCY)
      .map((runCase) => readRunStatus(runCase, ado, unsent.get(runCase.localCaseId))));
    statuses.push(...batch);
  }
  return statuses;
}

interface UnsentDraft {
  run: RunRow;
  hasFiles: boolean;
}

/** Drafts whose results were never sent to Azure DevOps, by local case id. */
async function listUnsentDrafts(suiteId: string): Promise<Map<string, UnsentDraft>> {
  const drafts = (await db.query.qaCaseRuns.findMany({
    where: and(eq(qaCaseRuns.suiteId, suiteId), eq(qaCaseRuns.status, 'draft')),
  })).filter((draft) => draft.adoRunId === null);
  if (drafts.length === 0) return new Map();
  const files = await db
    .select({ runId: qaCaseRunFiles.runId })
    .from(qaCaseRunFiles)
    .where(inArray(qaCaseRunFiles.runId, drafts.map((draft) => draft.id)));
  const withFiles = new Set(files.map((file) => file.runId));
  return new Map(drafts.map((run) => [run.localCaseId, { run, hasFiles: withFiles.has(run.id) }]));
}

function hasSavedResults(runCase: RunCase, draft: UnsentDraft | undefined): boolean {
  if (!draft) return false;
  const { run, hasFiles } = draft;
  return hasFiles
    || run.outcome !== null
    || run.comment.trim().length > 0
    || run.bugs.length > 0
    || currentStepResults(run.stepResults, runCase.steps)
      .some((step) => step.outcome !== null || step.comment.trim().length > 0);
}

/** The status of a case that is not in Azure DevOps. A saved case result is its Pass or Fail. */
function savedRunStatus(runCase: RunCase, draft: UnsentDraft | undefined): QaLabCaseRunStatus {
  const base = { localCaseId: runCase.localCaseId, runnable: true, local: true, runUrl: null, testCaseUrl: '' };
  if (!hasSavedResults(runCase, draft)) return { ...base, status: 'active', label: 'Active' };
  switch (draft?.run.outcome) {
    case 'passed':
      return { ...base, status: 'pass', label: 'Pass' };
    case 'failed':
      return { ...base, status: 'fail', label: 'Fail' };
    default:
      return { ...base, status: 'resume', label: 'Resume' };
  }
}

async function readRunStatus(
  runCase: RunCase,
  ado: Pick<QaCaseRunAdo, 'getTestCaseRunPoint'>,
  draft: UnsentDraft | undefined,
): Promise<QaLabCaseRunStatus> {
  if (!runCase.ado) return savedRunStatus(runCase, draft);
  const base = { localCaseId: runCase.localCaseId, testCaseUrl: runCase.ado.url };
  try {
    const point = await ado.getTestCaseRunPoint(runCase.ado.testCaseId, runCase.ado.preferred);
    if (!point) return { ...base, status: 'active', label: 'Active', runnable: false, runUrl: null };
    // Results saved in Apex and not finished yet are a run to resume.
    if (point.status === 'active' && hasSavedResults(runCase, draft)) {
      return { ...base, status: 'resume', label: 'Resume', runnable: true, local: true, runUrl: null };
    }
    return { ...base, status: point.status, label: point.label, runnable: true, runUrl: point.runUrl };
  } catch (error) {
    console.warn(
      `[qaCaseRun] Could not read the run status of Test Case ${runCase.ado.testCaseId}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return { ...base, status: 'unavailable', label: 'Status not available', runnable: false, runUrl: null };
  }
}

/** Sends the results recorded so far to Azure DevOps and leaves the run unfinished there. */
export async function pauseCaseRun(suiteId: string, localCaseId: string, ado: QaCaseRunAdo): Promise<QaLabCaseRun> {
  const runCase = await resolveRunCase(suiteId, localCaseId);
  const draft = await findDraft(runCase);
  if (!draft) throw new QaCaseRunInputError('Record a result before pausing');
  const { target, testCaseId, stepIdByOrder } = await requireRunTarget(runCase, ado);
  const existingRun = await unfinishedRunFor(runCase, draft, ado, true);
  const stepResults = currentStepResults(draft.stepResults, runCase.steps);
  // Attachments and Bugs go with the final result, so pausing twice does not copy them twice.
  const paused = await ado.publishManualTestResult({
    planId: target.planId,
    suiteId: target.suiteId,
    testCaseId,
    title: target.title,
    outcome: 'Paused',
    ...(existingRun ? { existingRun } : {}),
    comment: draft.comment,
    steps: adoSteps(stepResults, stepIdByOrder),
    attachments: [],
    bugIds: [],
  });
  return toRun(await updateRun(draft.id, {
    adoTestCaseId: testCaseId,
    adoPlanId: target.planId,
    adoSuiteId: target.suiteId,
    adoRunId: paused.runId,
    adoResultId: paused.resultId,
    adoRunUrl: paused.runUrl,
  }), runCase.steps);
}

/** Loads the unfinished Azure DevOps run into the draft, wherever it was paused. */
export async function resumeCaseRun(
  suiteId: string,
  localCaseId: string,
  ado: QaCaseRunAdo,
  user: RunUser,
): Promise<QaLabCaseRun> {
  const runCase = await resolveRunCase(suiteId, localCaseId);
  const { target } = await requireRunTarget(runCase, ado);
  const point = await requireRunPoint(runCase, ado);
  if (point.status !== 'resume' || point.runId === null || point.resultId === null) {
    throw new AdoTestSuiteConflictError('This run is no longer paused in Azure DevOps');
  }
  const progress = await ado.getTestRunProgress(point.runId, point.resultId);
  const orderByStepId = new Map(target.steps.map((step) => [step.stepId, step.order]));
  const stepByOrder = new Map(runCase.steps.map((step) => [step.order, step]));
  const adoResults = progress.steps.flatMap((result): QaLabRecordedStepResult[] => {
    const step = stepByOrder.get(orderByStepId.get(result.stepId) ?? -1);
    return step
      ? [{ order: step.order, outcome: result.outcome, comment: result.comment, action: step.action, expected: step.expected }]
      : [];
  });

  const draft = await findOrCreateDraft(runCase, user);
  const isSameRun = draft.adoRunId === point.runId;
  // Results saved in Apex and never sent belong to this run; those of another run do not.
  const usable = isSameRun || draft.adoRunId === null;
  const adoIsNewer = isSameRun && progress.updatedAt !== null
    && Date.parse(progress.updatedAt) > Date.parse(draft.updatedAt);
  const draftResults = usable ? currentStepResults(draft.stepResults, runCase.steps) : [];
  const draftComment = usable ? draft.comment : '';
  return toRun(await updateRun(draft.id, {
    outcome: usable ? draft.outcome : null,
    comment: (adoIsNewer ? progress.comment || draftComment : draftComment || progress.comment)
      .slice(0, MAX_RUN_COMMENT_LENGTH),
    stepResults: adoIsNewer ? mergeStepResults(adoResults, draftResults) : mergeStepResults(draftResults, adoResults),
    adoTestCaseId: target.adoTestCaseId,
    adoPlanId: point.planId,
    adoSuiteId: point.suiteId,
    adoRunId: point.runId,
    adoResultId: point.resultId,
    adoRunUrl: point.runUrl,
  }), runCase.steps);
}

/** Returns a finished case to active. Earlier runs stay in Azure DevOps. */
export async function startNewCaseRun(suiteId: string, localCaseId: string, ado: QaCaseRunAdo): Promise<void> {
  const runCase = await resolveRunCase(suiteId, localCaseId);
  const point = await requireRunPoint(runCase, ado);
  if (point.status === 'resume') {
    throw new AdoTestSuiteConflictError('This case has an unfinished run. Resume it instead');
  }
  await ado.resetTestPoints(point.planId, point.suiteId, point.pointIds);
  const draft = await findDraft(runCase);
  // A draft tied to a run belongs to the finished one. A draft never sent is the new run's progress.
  if (draft && draft.adoRunId !== null) await db.delete(qaCaseRuns).where(eq(qaCaseRuns.id, draft.id));
}

/**
 * Publishes the run in progress of a case that is already in Azure DevOps. With
 * `continueUnfinished`, a run paused in Azure DevOps is completed instead of adding a second one.
 */
export async function publishCaseRun(
  suiteId: string,
  localCaseId: string,
  ado: QaCaseRunAdo,
  options: { continueUnfinished?: boolean } = {},
): Promise<QaLabCaseRun> {
  const runCase = await resolveRunCase(suiteId, localCaseId);
  const draft = await findDraft(runCase);
  if (!draft) throw new QaCaseRunInputError('Record a result before publishing');
  return toRun(await publishRun(runCase, draft, ado, options.continueUnfinished));
}

/**
 * Publishes every run in progress that has an outcome and whose case is now in Azure
 * DevOps. Suite publish calls this after it creates the Test Cases.
 */
export async function publishSuiteRuns(
  suiteId: string,
  ado: QaCaseRunAdo,
  wait: SuiteWait = { timeoutMs: 15_000, intervalMs: 1_000 },
): Promise<QaLabRunPublishResult> {
  const drafts = await db.query.qaCaseRuns.findMany({
    where: and(eq(qaCaseRuns.suiteId, suiteId), eq(qaCaseRuns.status, 'draft'), isNotNull(qaCaseRuns.outcome)),
  });
  const result: QaLabRunPublishResult = { publishedLocalCaseIds: [], failures: [] };
  if (drafts.length === 0) return result;
  const runCases = await resolveSuiteRunCases(suiteId);
  // One deadline for the whole suite, so many cases cannot hold the request open.
  const deadline = Date.now() + wait.timeoutMs;
  for (const draft of drafts) {
    const runCase = runCases.get(draft.localCaseId);
    if (!runCase?.ado) continue;
    // A paused run stays paused until QA finishes it.
    if (draft.adoRunId !== null) continue;
    try {
      await waitForSuitePlacement(runCase.ado, ado, deadline, wait.intervalMs);
      await publishRun(runCase, draft, ado);
      result.publishedLocalCaseIds.push(draft.localCaseId);
    } catch (error) {
      result.failures.push({
        localCaseId: draft.localCaseId,
        message: error instanceof Error ? error.message : 'Publishing the results failed',
      });
    }
  }
  return result;
}

interface SuiteWait {
  timeoutMs: number;
  intervalMs: number;
}

/**
 * Azure DevOps fills a requirement suite shortly after the Test Case is linked to its PBI.
 * Waits until the case and its test point are there, or the deadline passes.
 */
async function waitForSuitePlacement(
  { testCaseId, preferred }: NonNullable<RunCase['ado']>,
  ado: QaCaseRunAdo,
  deadline: number,
  intervalMs: number,
): Promise<void> {
  if (!preferred) return;
  while (Date.now() < deadline) {
    if (await ado.getTestCaseRunTarget(testCaseId, preferred)
      && await ado.getTestCaseRunPoint(testCaseId, preferred)) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/** The failed steps and the comment that explains them, or null when there is nothing to file. */
export function describeFailure(run: Pick<RunRow, 'outcome' | 'comment' | 'stepResults'>): {
  failedSteps: QaLabRecordedStepResult[];
} | null {
  const failedSteps = run.stepResults.filter((step) => step.outcome === 'failed');
  if (run.outcome !== 'failed' && failedSteps.length === 0) return null;
  const explained = run.comment.trim().length > 0 || failedSteps.some((step) => step.comment.trim().length > 0);
  return explained ? { failedSteps } : null;
}

export function buildReproStepsHtml(
  testCase: { title: string; adoTestCaseId: number | null; adoTestCaseUrl: string | null },
  comment: string,
  failure: { failedSteps: QaLabRecordedStepResult[] },
): string {
  const caseName = testCase.adoTestCaseId !== null && testCase.adoTestCaseUrl
    ? `<a href="${escapeHtml(testCase.adoTestCaseUrl)}">Test Case ${testCase.adoTestCaseId}: ${escapeHtml(testCase.title)}</a>`
    : `the QA Lab case "${escapeHtml(testCase.title)}"`;
  const parts = [`<p>Found while running ${caseName}.</p>`];
  if (failure.failedSteps.length > 0) {
    parts.push('<ol>');
    for (const step of failure.failedSteps) {
      parts.push([
        `<li><b>Step ${step.order}:</b> ${multiline(step.action)}`,
        step.expected ? `<br/><b>Expected:</b> ${multiline(step.expected)}` : '',
        step.comment.trim() ? `<br/><b>Actual:</b> ${multiline(step.comment)}` : '',
        '</li>',
      ].join(''));
    }
    parts.push('</ol>');
  }
  if (comment.trim()) parts.push(`<p><b>Notes:</b> ${multiline(comment)}</p>`);
  return parts.join('');
}

/** Step results whose step text no longer matches the case. */
export function changedStepOrders(results: QaLabRecordedStepResult[], steps: QaLabTestCaseStep[]): number[] {
  const byOrder = new Map(steps.map((step) => [step.order, step]));
  return results
    .filter((result) => {
      const step = byOrder.get(result.order);
      return !step || step.action !== result.action || step.expected !== result.expected;
    })
    .map((result) => result.order);
}

function currentStepResults(results: QaLabRecordedStepResult[], steps: QaLabTestCaseStep[]): QaLabRecordedStepResult[] {
  const changed = new Set(changedStepOrders(results, steps));
  return results.filter((result) => !changed.has(result.order));
}

/** `first` wins where both have a result for a step. */
function mergeStepResults(first: QaLabRecordedStepResult[], second: QaLabRecordedStepResult[]): QaLabRecordedStepResult[] {
  const byOrder = new Map([...second, ...first].map((result) => [result.order, result]));
  return [...byOrder.values()].sort((left, right) => left.order - right.order);
}

function adoSteps(stepResults: QaLabRecordedStepResult[], stepIdByOrder: Map<number, number>) {
  return stepResults.flatMap((step) => {
    const stepId = stepIdByOrder.get(step.order);
    return step.outcome && stepId !== undefined
      ? [{ stepId, outcome: adoOutcome(step.outcome), comment: step.comment }]
      : [];
  });
}

async function requireRunTarget(runCase: RunCase, ado: QaCaseRunAdo) {
  if (!runCase.ado) throw new QaCaseRunInputError('Publish the suite to send this case and its results to Azure DevOps');
  const { testCaseId, preferred } = runCase.ado;
  const target = await ado.getTestCaseRunTarget(testCaseId, preferred);
  if (!target) throw new QaCaseRunInputError(`Test Case ${testCaseId} is in no Test Plan suite`);
  return { target, testCaseId, stepIdByOrder: new Map(target.steps.map((step) => [step.order, step.stepId])) };
}

async function requireRunPoint(runCase: RunCase, ado: QaCaseRunAdo): Promise<QaLabAdoRunPoint> {
  if (!runCase.ado) throw new QaCaseRunInputError('Publish the suite to run this case in Azure DevOps');
  const point = await ado.getTestCaseRunPoint(runCase.ado.testCaseId, runCase.ado.preferred);
  if (!point) throw new QaCaseRunInputError(`Test Case ${runCase.ado.testCaseId} is in no Test Plan suite`);
  return point;
}

/** The Azure DevOps run the draft continues, or undefined when it needs a new one. */
async function unfinishedRunFor(
  runCase: RunCase,
  draft: RunRow,
  ado: QaCaseRunAdo,
  lookUp: boolean,
): Promise<{ runId: number; resultId: number } | undefined> {
  if (draft.adoRunId !== null && draft.adoResultId !== null) {
    const { finished } = await ado.getTestRunProgress(draft.adoRunId, draft.adoResultId);
    if (finished) {
      throw new AdoTestSuiteConflictError('This run was already finished in Azure DevOps. Start a new run to test again');
    }
    return { runId: draft.adoRunId, resultId: draft.adoResultId };
  }
  if (!lookUp) return undefined;
  const point = await requireRunPoint(runCase, ado);
  return point.status === 'resume' && point.runId !== null && point.resultId !== null
    ? { runId: point.runId, resultId: point.resultId }
    : undefined;
}

async function publishRun(
  runCase: RunCase,
  draft: RunRow,
  ado: QaCaseRunAdo,
  continueUnfinished = false,
): Promise<RunRow> {
  if (!draft.outcome) throw new QaCaseRunInputError('Mark the case Passed or Failed before publishing');
  const { target, testCaseId, stepIdByOrder } = await requireRunTarget(runCase, ado);
  const existingRun = await unfinishedRunFor(runCase, draft, ado, continueUnfinished);
  const stepResults = currentStepResults(draft.stepResults, runCase.steps);
  const files = await db
    .select({ fileName: qaCaseRunFiles.fileName, content: qaCaseRunFiles.content, stepOrder: qaCaseRunFiles.stepOrder })
    .from(qaCaseRunFiles)
    .where(eq(qaCaseRunFiles.runId, draft.id))
    .orderBy(asc(qaCaseRunFiles.createdAt));

  const bugs: QaLabRunBug[] = [];
  for (const bug of draft.bugs) {
    if (!bug.linkedToTestCase) await ado.linkBugToTestCase(bug.id, testCaseId);
    bugs.push({ ...bug, linkedToTestCase: true });
  }

  const published = await ado.publishManualTestResult({
    planId: target.planId,
    suiteId: target.suiteId,
    testCaseId,
    title: target.title,
    outcome: adoOutcome(draft.outcome),
    ...(existingRun ? { existingRun } : {}),
    comment: draft.comment,
    steps: adoSteps(stepResults, stepIdByOrder),
    attachments: files.map((file) => {
      const stepId = file.stepOrder === null ? undefined : stepIdByOrder.get(file.stepOrder);
      return { fileName: file.fileName, content: file.content, ...(stepId !== undefined ? { stepId } : {}) };
    }),
    bugIds: bugs.map((bug) => bug.id),
  });
  return updateRun(draft.id, {
    status: 'published',
    stepResults,
    bugs,
    adoTestCaseId: testCaseId,
    adoPlanId: target.planId,
    adoSuiteId: target.suiteId,
    adoRunId: published.runId,
    adoResultId: published.resultId,
    adoRunUrl: published.runUrl,
    publishedAt: new Date().toISOString(),
  });
}

/** Uploads the run's files that are not in Azure DevOps yet and returns every file's URL. */
async function uploadRunFiles(runId: string, ado: QaCaseRunAdo): Promise<Array<{ url: string; fileName: string }>> {
  const files = await db
    .select({ id: qaCaseRunFiles.id, fileName: qaCaseRunFiles.fileName, content: qaCaseRunFiles.content, adoUrl: qaCaseRunFiles.adoUrl })
    .from(qaCaseRunFiles)
    .where(eq(qaCaseRunFiles.runId, runId))
    .orderBy(asc(qaCaseRunFiles.createdAt));
  const uploaded: Array<{ url: string; fileName: string }> = [];
  for (const file of files) {
    let url = file.adoUrl;
    if (!url) {
      url = (await ado.uploadWorkItemAttachment(file.fileName, file.content)).url;
      await db.update(qaCaseRunFiles).set({ adoUrl: url }).where(eq(qaCaseRunFiles.id, file.id));
    }
    uploaded.push({ url, fileName: file.fileName });
  }
  return uploaded;
}

async function loadSuiteRow(suiteId: string) {
  const suite = await db.query.qaAdoTestSuites.findFirst({
    where: eq(qaAdoTestSuites.id, suiteId),
    columns: { id: true, project: true, sourceSnapshot: true, testCasesJson: true, publishedCases: true },
  });
  if (!suite) throw new QaCaseNotFoundError('QA suite not found');
  return suite;
}

type SuiteRow = Awaited<ReturnType<typeof loadSuiteRow>>;

function toRunCase(
  suite: SuiteRow,
  localCaseId: string,
  match: { testCase: Record<string, unknown>; parentWorkItemId: number | null },
): RunCase {
  const ledger = publishedCasesFrom(suite.publishedCases).find((entry) => entry.localCaseId === localCaseId);
  const existing = match.testCase.existing as { adoTestCaseId?: unknown; url?: unknown } | undefined;
  const existingId = typeof existing?.adoTestCaseId === 'number' ? existing.adoTestCaseId : null;
  let ado: RunCase['ado'] = null;
  if (ledger) {
    ado = {
      testCaseId: ledger.adoTestCaseId,
      url: ledger.adoTestCaseUrl,
      ...(ledger.testPlanId !== undefined && ledger.testSuiteId !== undefined
        ? { preferred: { planId: ledger.testPlanId, suiteId: ledger.testSuiteId } }
        : {}),
    };
  } else if (existingId !== null) {
    ado = { testCaseId: existingId, url: typeof existing?.url === 'string' ? existing.url : '' };
  }
  return {
    suiteId: suite.id,
    localCaseId,
    project: suite.project,
    sourceSnapshot: suite.sourceSnapshot,
    title: typeof match.testCase.title === 'string' ? match.testCase.title : localCaseId,
    steps: caseRunSteps(match.testCase),
    parentWorkItemId: ledger?.parentWorkItemId ?? match.parentWorkItemId,
    ado,
  };
}

async function resolveRunCase(suiteId: string, localCaseId: string): Promise<RunCase> {
  const suite = await loadSuiteRow(suiteId);
  const match = findAdoSuiteCase(suite.testCasesJson, localCaseId);
  if (!match) throw new QaCaseNotFoundError(`Case ${localCaseId} is not in this suite`);
  return toRunCase(suite, localCaseId, match);
}

async function resolveSuiteRunCases(suiteId: string): Promise<Map<string, RunCase>> {
  const suite = await loadSuiteRow(suiteId);
  return new Map(listAdoSuiteCases(suite.testCasesJson)
    .map((match) => [match.localCaseId, toRunCase(suite, match.localCaseId, match)]));
}

function findDraft(runCase: RunCase): Promise<RunRow | undefined> {
  return db.query.qaCaseRuns.findFirst({
    where: and(
      eq(qaCaseRuns.suiteId, runCase.suiteId),
      eq(qaCaseRuns.localCaseId, runCase.localCaseId),
      eq(qaCaseRuns.status, 'draft'),
    ),
  });
}

function findLastPublished(runCase: RunCase): Promise<RunRow | undefined> {
  return db.query.qaCaseRuns.findFirst({
    where: and(
      eq(qaCaseRuns.suiteId, runCase.suiteId),
      eq(qaCaseRuns.localCaseId, runCase.localCaseId),
      eq(qaCaseRuns.status, 'published'),
    ),
    orderBy: [desc(qaCaseRuns.publishedAt)],
  });
}

async function findOrCreateDraft(runCase: RunCase, user: RunUser): Promise<RunRow> {
  const existing = await findDraft(runCase);
  if (existing) return existing;
  const [row] = await db
    .insert(qaCaseRuns)
    .values({
      suiteId: runCase.suiteId,
      localCaseId: runCase.localCaseId,
      project: runCase.project,
      adoTestCaseId: runCase.ado?.testCaseId ?? null,
      parentWorkItemId: runCase.parentWorkItemId,
      createdBy: user.id,
      createdByName: user.name,
    })
    .onConflictDoNothing()
    .returning();
  const draft = row ?? (await findDraft(runCase));
  if (!draft) throw new Error('Failed to start the run');
  return draft;
}

async function updateRun(id: string, values: Partial<typeof qaCaseRuns.$inferInsert>): Promise<RunRow> {
  const [row] = await db
    .update(qaCaseRuns)
    .set({ ...values, updatedAt: new Date().toISOString() })
    .where(eq(qaCaseRuns.id, id))
    .returning();
  if (!row) throw new QaCaseNotFoundError('The run no longer exists');
  return row;
}

function listFiles(runId: string) {
  return db.select(fileColumns).from(qaCaseRunFiles).where(eq(qaCaseRunFiles.runId, runId)).orderBy(asc(qaCaseRunFiles.createdAt));
}

function validateSave(
  input: QaLabSaveCaseRunRequest,
  steps: QaLabTestCaseStep[],
): Pick<RunRow, 'outcome' | 'comment' | 'stepResults'> {
  if (!isOutcomeOrNull(input?.outcome)) throw new QaCaseRunInputError('outcome must be passed, failed, or null');
  if (typeof input.comment !== 'string' || input.comment.length > MAX_RUN_COMMENT_LENGTH) {
    throw new QaCaseRunInputError(`comment must be up to ${MAX_RUN_COMMENT_LENGTH} characters`);
  }
  if (!Array.isArray(input.stepResults)) throw new QaCaseRunInputError('stepResults must be a list');
  const byOrder = new Map(steps.map((step) => [step.order, step]));
  const seen = new Set<number>();
  const stepResults = input.stepResults.map((result) => {
    const step = byOrder.get(result?.order);
    if (!step || seen.has(step.order)) throw new QaCaseRunInputError('Each step result needs a unique step of this case');
    if (!isOutcomeOrNull(result.outcome)) throw new QaCaseRunInputError('A step outcome must be passed, failed, or null');
    if (typeof result.comment !== 'string' || result.comment.length > MAX_RUN_COMMENT_LENGTH) {
      throw new QaCaseRunInputError(`A step comment must be up to ${MAX_RUN_COMMENT_LENGTH} characters`);
    }
    seen.add(step.order);
    return { order: step.order, outcome: result.outcome, comment: result.comment, action: step.action, expected: step.expected };
  });
  return { outcome: input.outcome, comment: input.comment, stepResults };
}

function isOutcomeOrNull(value: unknown): value is QaLabRunOutcome | null {
  return value === null || value === 'passed' || value === 'failed';
}

function adoOutcome(outcome: QaLabRunOutcome): 'Passed' | 'Failed' {
  switch (outcome) {
    case 'passed':
      return 'Passed';
    case 'failed':
      return 'Failed';
    default: {
      const unhandled: never = outcome;
      throw new Error(`Unhandled outcome ${String(unhandled)}`);
    }
  }
}

/** With `steps`, a draft's results for steps that changed since are left out. */
async function toRun(row: RunRow, steps?: QaLabTestCaseStep[]): Promise<QaLabCaseRun> {
  const files = await listFiles(row.id);
  return {
    id: row.id,
    status: row.status,
    outcome: row.outcome ?? null,
    comment: row.comment,
    stepResults: steps && row.status === 'draft' ? currentStepResults(row.stepResults, steps) : row.stepResults,
    attachments: files.map((file) => ({
      id: file.id,
      fileName: file.fileName,
      size: file.size,
      ...(file.stepOrder !== null ? { stepOrder: file.stepOrder } : {}),
    })),
    bugs: row.bugs,
    adoRunUrl: row.adoRunUrl,
    publishedAt: row.publishedAt,
    updatedAt: row.updatedAt,
  };
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function multiline(value: string): string {
  return escapeHtml(value.trim()).replace(/\r?\n/g, '<br/>');
}
