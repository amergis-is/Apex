import type { QaLabWorkItemBug } from '../../shared/types/qaLab';
import type { AzureDevOpsService } from './azureDevOps';
import {
  MAX_RUN_ATTACHMENT_BYTES,
  MAX_RUN_ATTACHMENTS,
  MAX_RUN_COMMENT_LENGTH,
  multiline,
  parseBugAssignee,
} from './qaCaseRunService';

const MAX_BUG_TITLE_LENGTH = 255;

export type QaWorkItemBugAdo = Pick<
  AzureDevOpsService,
  'getBugParentFields' | 'uploadWorkItemAttachment' | 'createBugWorkItem'
>;

export class QaWorkItemBugInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QaWorkItemBugInputError';
  }
}

export class QaWorkItemBugRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QaWorkItemBugRejectedError';
  }
}

function hasNumericHttpStatus(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const record = err as { statusCode?: unknown; status?: unknown };
  return typeof record.statusCode === 'number' || typeof record.status === 'number';
}

function rethrowAdoError(err: unknown, checkEmptyId = false): never {
  if (hasNumericHttpStatus(err)) {
    const message = err instanceof Error ? err.message : String(err);
    throw new QaWorkItemBugRejectedError(message);
  }
  if (checkEmptyId && err instanceof Error && err.message.startsWith('Failed to create Bug')) {
    throw new QaWorkItemBugRejectedError(err.message);
  }
  throw err;
}

export async function createWorkItemBug(
  ado: QaWorkItemBugAdo,
  input: {
    project: string;
    parentId: number;
    title: string;
    description: string;
    /** Email of the person to assign the Bug to. Omit to leave it unassigned. */
    assignedTo?: unknown;
    files: Array<{ fileName: string; content: Buffer }>;
  },
): Promise<QaLabWorkItemBug> {
  const project = typeof input.project === 'string' ? input.project.trim() : '';
  if (!project) {
    throw new QaWorkItemBugInputError('Project is required');
  }

  if (!Number.isInteger(input.parentId) || input.parentId <= 0) {
    throw new QaWorkItemBugInputError('Parent work item id must be a positive integer');
  }

  const trimmedTitle = typeof input.title === 'string' ? input.title.trim() : '';
  if (trimmedTitle.length === 0 || trimmedTitle.length > MAX_BUG_TITLE_LENGTH) {
    throw new QaWorkItemBugInputError(
      `Title must be between 1 and ${MAX_BUG_TITLE_LENGTH} characters`,
    );
  }

  if (typeof input.description !== 'string' || input.description.length > MAX_RUN_COMMENT_LENGTH) {
    throw new QaWorkItemBugInputError(
      `Description must be at most ${MAX_RUN_COMMENT_LENGTH} characters`,
    );
  }

  const { assignedTo, error: assigneeError } = parseBugAssignee(input.assignedTo);
  if (assigneeError) {
    throw new QaWorkItemBugInputError(assigneeError);
  }

  if (input.files.length > MAX_RUN_ATTACHMENTS) {
    throw new QaWorkItemBugInputError(`At most ${MAX_RUN_ATTACHMENTS} attachments are allowed`);
  }

  for (const file of input.files) {
    if (file.content.length === 0) {
      throw new QaWorkItemBugInputError(`Attachment "${file.fileName}" is empty`);
    }
    if (file.content.length > MAX_RUN_ATTACHMENT_BYTES) {
      throw new QaWorkItemBugInputError(
        `Attachment "${file.fileName}" exceeds the ${MAX_RUN_ATTACHMENT_BYTES} byte limit`,
      );
    }
  }

  let parent: { areaPath: string; teamProject: string; workItemType: string } | null;
  try {
    parent = await ado.getBugParentFields(input.parentId);
  } catch (err) {
    rethrowAdoError(err);
  }

  if (!parent) {
    throw new QaWorkItemBugInputError('Parent work item not found');
  }

  if (parent.teamProject !== project) {
    throw new QaWorkItemBugInputError('Parent work item does not belong to this project');
  }

  const attachments: Array<{ url: string; fileName: string }> = [];
  for (const file of input.files) {
    try {
      const uploaded = await ado.uploadWorkItemAttachment(file.fileName, file.content);
      attachments.push({ url: uploaded.url, fileName: file.fileName });
    } catch (err) {
      rethrowAdoError(err);
    }
  }

  const reproStepsHtml =
    input.description.trim().length === 0 ? '' : `<p>${multiline(input.description)}</p>`;

  let created: { id: number; url: string };
  try {
    created = await ado.createBugWorkItem({
      title: trimmedTitle,
      reproStepsHtml,
      parentId: input.parentId,
      areaPath: parent.areaPath,
      ...(assignedTo ? { assignedTo } : {}),
      attachments,
    });
  } catch (err) {
    rethrowAdoError(err, true);
  }

  return {
    id: created.id,
    url: created.url,
    title: trimmedTitle,
  };
}
