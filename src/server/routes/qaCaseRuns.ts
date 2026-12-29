import { Router, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import { requirePermission, requireProjectAccess } from '../middleware/rbac';
import { getDisplayName, getUserId } from '../utils/requestUser';
import { adoWriteForRequest, isAdoUserAuthError } from '../services/adoFactory';
import { AdoTestSuiteConflictError, getLatestAdoTestSuite } from '../services/adoTestCaseSuiteService';
import { AzureDevOpsService } from '../services/azureDevOps';
import { isFeatureEnabled } from '../services/featureFlagService';
import { QaCaseNotFoundError } from '../services/qaCaseRegenerationService';
import {
  MAX_RUN_ATTACHMENT_BYTES,
  MAX_RUN_ATTACHMENTS,
  MAX_RUN_COMMENT_LENGTH,
  QaCaseRunInputError,
  addRunAttachment,
  createRunBug,
  getCaseRunState,
  getRunAttachmentFile,
  listSuiteRunStatuses,
  pauseCaseRun,
  publishCaseRun,
  removeRunAttachment,
  resumeCaseRun,
  saveCaseRun,
  startNewCaseRun,
} from '../services/qaCaseRunService';
import {
  QaWorkItemBugInputError,
  QaWorkItemBugRejectedError,
  createWorkItemBug,
} from '../services/qaWorkItemBugService';
import { QA_LAB_RUN_STATUS_FLAG, type QaLabSaveCaseRunRequest } from '../../shared/types/qaLab';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_RUN_ATTACHMENT_BYTES, files: 1 } });
const bugUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RUN_ATTACHMENT_BYTES, files: MAX_RUN_ATTACHMENTS },
}).array('files', MAX_RUN_ATTACHMENTS);
const RUN_PATH = '/ado-test-suites/:suiteId/cases/:localCaseId/run';
/** Only these open in the browser; anything else downloads, so an uploaded file cannot run script. */
const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain']);

async function runAdo(req: Request) {
  const suite = await getLatestAdoTestSuite(undefined, undefined, req.params.suiteId);
  if (!suite) throw new QaCaseNotFoundError('QA suite not found');
  return adoWriteForRequest(req, suite.project);
}

function runUser(req: Request) {
  return { id: getUserId(req), name: getDisplayName(req) };
}

function sendRunError(err: unknown, res: Response, next: NextFunction): void {
  if (err instanceof QaCaseNotFoundError) {
    res.status(404).json({ error: err.message });
    return;
  }
  if (err instanceof QaCaseRunInputError) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (err instanceof AdoTestSuiteConflictError) {
    res.status(409).json({ error: err.message });
    return;
  }
  if (isAdoUserAuthError(err)) {
    res.status(403).json({ error: err.message });
    return;
  }
  const status = (err as { statusCode?: number; status?: number })?.statusCode
    ?? (err as { status?: number })?.status;
  if (status === 401 || status === 403) {
    res.status(403).json({
      error: 'Azure DevOps denied access. Running tests needs Test Plans access (Basic + Test Plans or Visual Studio Enterprise).',
    });
    return;
  }
  next(err);
}

router.get(RUN_PATH, requirePermission('interviews:manage'), async (req, res, next) => {
  try {
    res.json(await getCaseRunState(req.params.suiteId, req.params.localCaseId));
  } catch (err) {
    sendRunError(err, res, next);
  }
});

router.put(RUN_PATH, requirePermission('interviews:manage'), async (req, res, next) => {
  try {
    res.json(await saveCaseRun(
      req.params.suiteId,
      req.params.localCaseId,
      (req.body ?? {}) as QaLabSaveCaseRunRequest,
      runUser(req),
    ));
  } catch (err) {
    sendRunError(err, res, next);
  }
});

router.post(`${RUN_PATH}/attachments`, requirePermission('interviews:manage'), (req, res, next) => {
  upload.single('file')(req, res, async (uploadErr: unknown) => {
    if (uploadErr) {
      const tooLarge = uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE';
      res.status(tooLarge ? 413 : 400).json({ error: tooLarge ? 'Attachments can be up to 10 MB' : 'Invalid upload' });
      return;
    }
    try {
      const file = req.file;
      if (!file?.buffer) {
        res.status(400).json({ error: 'file is required' });
        return;
      }
      const rawStep = (req.body as { stepOrder?: unknown } | undefined)?.stepOrder;
      const stepOrder = rawStep === undefined || rawStep === '' ? undefined : Number(rawStep);
      if (stepOrder !== undefined && !Number.isInteger(stepOrder)) {
        res.status(400).json({ error: 'stepOrder must be a step number' });
        return;
      }
      res.status(201).json(await addRunAttachment(
        req.params.suiteId,
        req.params.localCaseId,
        {
          fileName: file.originalname.slice(0, 200),
          contentType: file.mimetype || null,
          content: file.buffer,
          ...(stepOrder !== undefined ? { stepOrder } : {}),
        },
        runUser(req),
      ));
    } catch (err) {
      sendRunError(err, res, next);
    }
  });
});

router.get(`${RUN_PATH}/attachments/:fileId`, requirePermission('interviews:manage'), async (req, res, next) => {
  try {
    const file = await getRunAttachmentFile(req.params.suiteId, req.params.localCaseId, req.params.fileId);
    const inline = file.contentType !== null && INLINE_TYPES.has(file.contentType);
    res.setHeader('Content-Type', inline && file.contentType ? file.contentType : 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    res.send(file.content);
  } catch (err) {
    sendRunError(err, res, next);
  }
});

router.delete(`${RUN_PATH}/attachments/:fileId`, requirePermission('interviews:manage'), async (req, res, next) => {
  try {
    res.json(await removeRunAttachment(req.params.suiteId, req.params.localCaseId, req.params.fileId));
  } catch (err) {
    sendRunError(err, res, next);
  }
});

/**
 * QA Lab: people a Bug can be assigned to, the members of every team in the
 * selected Azure DevOps project.
 */
router.get('/work-items/assignable-users', requirePermission('planning:qa'), async (req, res, next) => {
  try {
    const project = typeof req.query.project === 'string' ? req.query.project.trim() : '';
    if (!project) {
      res.status(400).json({ error: 'A project query parameter is required' });
      return;
    }
    if (project.toLowerCase() === 'apex') {
      res.json({ users: [] });
      return;
    }

    res.json({ users: await new AzureDevOpsService(project).listProjectAssignableUsers() });
  } catch (err) {
    next(err);
  }
});

/**
 * QA Lab: every state Azure DevOps allows for each QA Lab work item type in
 * the selected project, including states that no work item uses yet.
 */
router.get('/work-items/states', requirePermission('planning:qa'), async (req, res, next) => {
  try {
    const project = typeof req.query.project === 'string' ? req.query.project.trim() : '';
    if (!project) {
      res.status(400).json({ error: 'A project query parameter is required' });
      return;
    }
    if (project.toLowerCase() === 'apex') {
      res.json({ statesByType: {} });
      return;
    }

    res.json({ statesByType: await new AzureDevOpsService(project).listProjectWorkItemStates() });
  } catch (err) {
    next(err);
  }
});

/** Azure DevOps refused the request for a reason the tester can read, such as an assignee it does not accept. */
function isAdoRejection(err: unknown): err is Error {
  if (!(err instanceof Error)) return false;
  const status = (err as { statusCode?: number }).statusCode ?? (err as { status?: number }).status;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 401 && status !== 403;
}

router.post(`${RUN_PATH}/bug`, requirePermission('interviews:manage'), async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as { assignedTo?: unknown };
    res.status(201).json(await createRunBug(
      req.params.suiteId,
      req.params.localCaseId,
      await runAdo(req),
      { assignedTo: body.assignedTo },
    ));
  } catch (err) {
    if (isAdoRejection(err)) {
      res.status(422).json({ error: err.message });
      return;
    }
    sendRunError(err, res, next);
  }
});

router.post(`${RUN_PATH}/publish`, requirePermission('interviews:manage'), async (req, res, next) => {
  let continueUnfinished = false;
  try {
    const suite = await getLatestAdoTestSuite(undefined, undefined, req.params.suiteId);
    if (!suite) throw new QaCaseNotFoundError('QA suite not found');
    continueUnfinished = await isFeatureEnabled(QA_LAB_RUN_STATUS_FLAG, {
      userId: getUserId(req),
      project: suite.project,
    });
    res.json(await publishCaseRun(
      req.params.suiteId,
      req.params.localCaseId,
      await adoWriteForRequest(req, suite.project),
      { continueUnfinished },
    ));
  } catch (err) {
    if (continueUnfinished) sendRunUpdateError(err, res);
    else sendRunError(err, res, next);
  }
});

const queryProject = (req: Request): string | undefined =>
  (typeof req.query.project === 'string' ? req.query.project.trim() : undefined);

/** Needs the flag, and a suite of the project whose access was checked. Runs after requireProjectAccess. */
const requireRunStatusSuite: RequestHandler = async (req, res, next) => {
  try {
    const project = queryProject(req);
    if (!project) {
      res.status(400).json({ error: 'A project query parameter is required' });
      return;
    }
    const enabled = await isFeatureEnabled(QA_LAB_RUN_STATUS_FLAG, { userId: getUserId(req), project });
    // @feature-flag:qa-lab-test-run-status start winner=enabled
    if (!enabled) {
      // @feature-flag:qa-lab-test-run-status disabled-start
      res.status(404).json({ error: 'Not found' });
      return;
      // @feature-flag:qa-lab-test-run-status disabled-end
    }
    // @feature-flag:qa-lab-test-run-status enabled-start
    const suite = await getLatestAdoTestSuite(undefined, undefined, req.params.suiteId);
    if (!suite || suite.project !== project) {
      res.status(404).json({ error: 'QA suite not found' });
      return;
    }
    next();
    // @feature-flag:qa-lab-test-run-status enabled-end
    // @feature-flag:qa-lab-test-run-status end
  } catch (err) {
    next(err);
  }
};

/** As sendRunError, with a readable message when Azure DevOps itself fails. */
function sendRunUpdateError(err: unknown, res: Response): void {
  sendRunError(err, res, (unhandled) => {
    console.error('[qaCaseRun] Azure DevOps run update failed', unhandled);
    res.status(502).json({ error: 'Azure DevOps could not update this run. Finish it in Azure DevOps, or try again.' });
  });
}

router.get(
  '/ado-test-suites/:suiteId/run-statuses',
  requirePermission('planning:qa'),
  requireProjectAccess(queryProject),
  requireRunStatusSuite,
  async (req, res, next) => {
    try {
      const statuses = await listSuiteRunStatuses(req.params.suiteId, new AzureDevOpsService(queryProject(req)));
      res.json({ statuses });
    } catch (err) {
      sendRunError(err, res, next);
    }
  },
);

const runUpdateGuards = [
  requirePermission('interviews:manage'),
  requireProjectAccess(queryProject),
  requireRunStatusSuite,
];

router.post(`${RUN_PATH}/pause`, ...runUpdateGuards, async (req, res) => {
  try {
    res.json(await pauseCaseRun(req.params.suiteId, req.params.localCaseId, await runAdo(req)));
  } catch (err) {
    sendRunUpdateError(err, res);
  }
});

router.post(`${RUN_PATH}/resume`, ...runUpdateGuards, async (req, res) => {
  try {
    res.json(await resumeCaseRun(req.params.suiteId, req.params.localCaseId, await runAdo(req), runUser(req)));
  } catch (err) {
    sendRunUpdateError(err, res);
  }
});

router.post(`${RUN_PATH}/new-run`, ...runUpdateGuards, async (req, res) => {
  try {
    await startNewCaseRun(req.params.suiteId, req.params.localCaseId, await runAdo(req));
    res.status(204).end();
  } catch (err) {
    sendRunUpdateError(err, res);
  }
});

interface WorkItemBugLogMeta {
  project: string;
  parentId: number;
  attachmentCount: number;
  userId: string;
}

function sendWorkItemBugError(
  err: unknown,
  res: Response,
  next: NextFunction,
  meta: WorkItemBugLogMeta,
): void {
  if (err instanceof QaWorkItemBugInputError) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (err instanceof QaWorkItemBugRejectedError) {
    console.info('qa-lab.work-item-bug.rejected', {
      project: meta.project,
      parentId: meta.parentId,
      status: 422,
      attachmentCount: meta.attachmentCount,
      userId: meta.userId,
    });
    res.status(422).json({ error: err.message });
    return;
  }
  if (isAdoUserAuthError(err)) {
    console.info('qa-lab.work-item-bug.rejected', {
      project: meta.project,
      parentId: meta.parentId,
      status: 403,
      attachmentCount: meta.attachmentCount,
      userId: meta.userId,
    });
    res.status(403).json({ error: err instanceof Error ? err.message : String(err) });
    return;
  }
  next(err);
}

router.post(
  '/work-items/:workItemId/bug',
  requirePermission('interviews:manage'),
  requireProjectAccess((req) => req.query.project as string | undefined),
  (req, res, next) => {
    bugUpload(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        if (uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({ error: 'Attachments can be up to 10 MB' });
          return;
        }
        if (
          uploadErr instanceof multer.MulterError
          && (uploadErr.code === 'LIMIT_UNEXPECTED_FILE' || uploadErr.code === 'LIMIT_FILE_COUNT')
        ) {
          res.status(400).json({ error: 'A Bug can have up to 20 attachments' });
          return;
        }
        res.status(400).json({ error: 'Invalid upload' });
        return;
      }

      const rawWorkItemId = req.params.workItemId;
      const workItemId = /^\d+$/.test(rawWorkItemId) ? Number(rawWorkItemId) : NaN;
      if (!Number.isSafeInteger(workItemId) || workItemId <= 0) {
        res.status(400).json({ error: 'workItemId must be a positive integer' });
        return;
      }

      const project = typeof req.query.project === 'string' ? req.query.project.trim() : '';
      if (!project) {
        res.status(400).json({ error: 'project is required' });
        return;
      }

      const body = (req.body ?? {}) as {
        title?: unknown;
        description?: unknown;
        assignedTo?: unknown;
      };
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      if (title.length === 0 || title.length > 255) {
        res.status(400).json({ error: 'Title must be between 1 and 255 characters' });
        return;
      }

      const rawDescription = body.description === undefined ? '' : body.description;
      if (typeof rawDescription !== 'string' || rawDescription.length > MAX_RUN_COMMENT_LENGTH) {
        res.status(400).json({ error: `Description must be at most ${MAX_RUN_COMMENT_LENGTH} characters` });
        return;
      }

      if (body.assignedTo !== undefined && typeof body.assignedTo !== 'string') {
        res.status(400).json({ error: 'Assignee must be a string' });
        return;
      }
      const assignedTo = typeof body.assignedTo === 'string' ? body.assignedTo.trim() : '';

      const uploadedFiles = (req.files as Express.Multer.File[] | undefined) ?? [];
      for (const file of uploadedFiles) {
        if (!file.buffer || file.buffer.length === 0) {
          res.status(400).json({ error: 'Attachments cannot be empty' });
          return;
        }
      }

      const files = uploadedFiles.map((file) => ({
        fileName: file.originalname.slice(0, 200),
        content: file.buffer,
      }));
      const userId = getUserId(req);

      try {
        const ado = await adoWriteForRequest(req, project);
        const bug = await createWorkItemBug(ado, {
          project,
          parentId: workItemId,
          title,
          description: rawDescription,
          ...(assignedTo ? { assignedTo } : {}),
          files,
        });
        console.info('qa-lab.work-item-bug.created', {
          project,
          parentId: workItemId,
          bugId: bug.id,
          attachmentCount: files.length,
          userId,
        });
        res.status(201).json(bug);
      } catch (err) {
        sendWorkItemBugError(err, res, next, {
          project,
          parentId: workItemId,
          attachmentCount: files.length,
          userId,
        });
      }
    });
  },
);

export default router;
