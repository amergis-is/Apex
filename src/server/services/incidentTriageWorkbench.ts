/**
 * Live ServiceNow workbench operations for one incident: read all fields/journal/attachments/choices,
 * update any writable field, post work notes or customer comments with optional attachments, and
 * upload/download ticket attachments. All writes use the shared ServiceNow service account and stamp
 * the Apex user's display name onto notes and comments.
 */
import type {
  IncidentAttachment,
  IncidentJournalEntry,
  IncidentLiveDetails,
  IncidentUpdateServiceNowRequest,
} from '../../shared/types/incidentTriage';
import { getIncidentDetail, getSettings, upsertIncident } from './incidentTriageStore';
import { computeContentHash, toStoredRow } from './incidentTriageSweep';
import {
  downloadIncidentAttachment,
  getIncidentLive,
  listActiveAssignmentGroups,
  listAssignmentGroupMembers,
  listIncidentAttachments,
  listIncidentChoices,
  listIncidentJournal,
  patchIncident,
  uploadIncidentAttachment,
} from './serviceNowClient';

export const MAX_INCIDENT_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_INCIDENT_ATTACHMENTS_PER_REQUEST = 5;
export const MAX_NOTE_LENGTH = 10_000;
const FIELD_NAME_PATTERN = /^[a-z][a-z0-9_]{0,79}$/;
const READ_ONLY_SYSTEM_FIELDS = new Set([
  'sys_id',
  'number',
  'sys_created_on',
  'sys_created_by',
  'sys_updated_on',
  'sys_updated_by',
  'sys_mod_count',
  'sys_class_name',
  'sys_domain',
  'sys_domain_path',
]);

const CHOICE_ELEMENTS = [
  'state',
  'priority',
  'impact',
  'urgency',
  'category',
  'subcategory',
  'close_code',
  'contact_type',
  'hold_reason',
] as const;

export class IncidentWorkbenchInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'IncidentWorkbenchInputError';
  }
}

export function stampAuthorNote(actorName: string, text: string): string {
  const trimmed = text.trim();
  const who = actorName.trim() || 'Apex User';
  return `[Apex: ${who}] ${trimmed}`;
}

export async function loadIncidentLiveDetails(
  project: string,
  incidentId: string,
): Promise<IncidentLiveDetails | null> {
  const detail = await getIncidentDetail(project, incidentId);
  if (!detail) return null;
  const sysId = detail.incident.sysId;
  const [live, journal, attachments, choices, assignmentGroups, settings] = await Promise.all([
    getIncidentLive(sysId),
    listIncidentJournal(sysId),
    listIncidentAttachments(sysId),
    listIncidentChoices(CHOICE_ELEMENTS),
    listActiveAssignmentGroups().catch(() => []),
    getSettings(project),
  ]);

  const groupMembers = live.row.assignmentGroupSysId
    ? await listAssignmentGroupMembers(live.row.assignmentGroupSysId).catch(() => [])
    : [];

  // Keep local DB row fresh with live ServiceNow fields (including assigned_to).
  await upsertIncident(project, toStoredRow(live.row), computeContentHash(live.row));

  return {
    sysId,
    number: live.row.number || detail.incident.number,
    fields: live.fields,
    journal,
    attachments,
    choices,
    assignmentGroups,
    groupMembers,
    closeTemplates: settings?.closeTemplates ?? [],
    adoProductionIssueAssignee: settings?.adoProductionIssueAssignee ?? null,
  };
}

export async function updateIncidentInServiceNow(
  project: string,
  incidentId: string,
  input: IncidentUpdateServiceNowRequest,
  actorName: string,
): Promise<IncidentLiveDetails | null> {
  const detail = await getIncidentDetail(project, incidentId);
  if (!detail) return null;

  const patch: Record<string, string> = {};
  if (input.fields !== undefined) {
    if (typeof input.fields !== 'object' || input.fields === null || Array.isArray(input.fields)) {
      throw new IncidentWorkbenchInputError('fields must be an object');
    }
    for (const [key, rawValue] of Object.entries(input.fields)) {
      if (!FIELD_NAME_PATTERN.test(key)) {
        throw new IncidentWorkbenchInputError(`Invalid ServiceNow field name "${key}"`);
      }
      if (READ_ONLY_SYSTEM_FIELDS.has(key)) {
        throw new IncidentWorkbenchInputError(`Field "${key}" is read-only in ServiceNow`);
      }
      if (typeof rawValue !== 'string') {
        throw new IncidentWorkbenchInputError(`Value for field "${key}" must be a string`);
      }
      patch[key] = rawValue;
    }
  }

  if (input.workNotes !== undefined) {
    if (typeof input.workNotes !== 'string') {
      throw new IncidentWorkbenchInputError('workNotes must be a string');
    }
    const trimmed = input.workNotes.trim();
    if (trimmed.length > MAX_NOTE_LENGTH) {
      throw new IncidentWorkbenchInputError(`Work note must be at most ${MAX_NOTE_LENGTH} characters`);
    }
    if (trimmed !== '') patch.work_notes = stampAuthorNote(actorName, trimmed);
  }

  if (input.comments !== undefined) {
    if (typeof input.comments !== 'string') {
      throw new IncidentWorkbenchInputError('comments must be a string');
    }
    const trimmed = input.comments.trim();
    if (trimmed.length > MAX_NOTE_LENGTH) {
      throw new IncidentWorkbenchInputError(`Comment must be at most ${MAX_NOTE_LENGTH} characters`);
    }
    if (trimmed !== '') patch.comments = stampAuthorNote(actorName, trimmed);
  }

  if (Object.keys(patch).length === 0) {
    throw new IncidentWorkbenchInputError('At least one field, work note, or comment is required');
  }

  const sysId = detail.incident.sysId;
  const updated = await patchIncident(sysId, patch);
  await upsertIncident(project, toStoredRow(updated.row), computeContentHash(updated.row));

  const [journal, attachments, choices, assignmentGroups, settings] = await Promise.all([
    listIncidentJournal(sysId),
    listIncidentAttachments(sysId),
    listIncidentChoices(CHOICE_ELEMENTS),
    listActiveAssignmentGroups().catch(() => []),
    getSettings(project),
  ]);

  const groupMembers = updated.row.assignmentGroupSysId
    ? await listAssignmentGroupMembers(updated.row.assignmentGroupSysId).catch(() => [])
    : [];

  return {
    sysId,
    number: updated.row.number || detail.incident.number,
    fields: updated.fields,
    journal,
    attachments,
    choices,
    assignmentGroups,
    groupMembers,
    closeTemplates: settings?.closeTemplates ?? [],
    adoProductionIssueAssignee: settings?.adoProductionIssueAssignee ?? null,
  };
}

export async function postIncidentNoteWithAttachments(
  project: string,
  incidentId: string,
  input: {
    kind: 'work_notes' | 'comments';
    text: string;
    files: Array<{ fileName: string; contentType: string; buffer: Buffer }>;
  },
  actorName: string,
): Promise<{ journal: IncidentJournalEntry[]; attachments: IncidentAttachment[] } | null> {
  if (input.kind !== 'work_notes' && input.kind !== 'comments') {
    throw new IncidentWorkbenchInputError('Note kind must be work_notes or comments');
  }
  const trimmed = input.text.trim();
  if (trimmed === '' && input.files.length === 0) {
    throw new IncidentWorkbenchInputError('Enter a note/comment or attach at least one file');
  }
  if (trimmed.length > MAX_NOTE_LENGTH) {
    throw new IncidentWorkbenchInputError(`Text must be at most ${MAX_NOTE_LENGTH} characters`);
  }

  const detail = await getIncidentDetail(project, incidentId);
  if (!detail) return null;
  const sysId = detail.incident.sysId;

  const uploadedNames: string[] = [];
  for (const file of input.files) {
    const uploaded = await uploadIncidentAttachment(sysId, file);
    uploadedNames.push(uploaded.fileName || file.fileName);
  }

  const attachmentLines = uploadedNames.map((name) => `[Attachment: ${name}]`).join('\n');
  const combinedText = [trimmed, attachmentLines].filter(Boolean).join('\n');
  const stamped = stampAuthorNote(actorName, combinedText);

  const updated = await patchIncident(sysId, { [input.kind]: stamped });
  await upsertIncident(project, toStoredRow(updated.row), computeContentHash(updated.row));

  const [journal, attachments] = await Promise.all([
    listIncidentJournal(sysId),
    listIncidentAttachments(sysId),
  ]);
  return { journal, attachments };
}

export async function uploadIncidentFiles(
  project: string,
  incidentId: string,
  files: Array<{ fileName: string; contentType: string; buffer: Buffer }>,
): Promise<IncidentAttachment[] | null> {
  if (files.length === 0) {
    throw new IncidentWorkbenchInputError('At least one file is required');
  }
  const detail = await getIncidentDetail(project, incidentId);
  if (!detail) return null;
  const sysId = detail.incident.sysId;
  for (const file of files) {
    await uploadIncidentAttachment(sysId, file);
  }
  return listIncidentAttachments(sysId);
}

export async function getIncidentAttachmentFile(
  project: string,
  incidentId: string,
  attachmentSysId: string,
): Promise<{ buffer: Buffer; contentType: string; fileName: string } | null> {
  const detail = await getIncidentDetail(project, incidentId);
  if (!detail) return null;
  return downloadIncidentAttachment(detail.incident.sysId, attachmentSysId);
}
