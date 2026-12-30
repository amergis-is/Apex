/**
 * Attempt-local pinned repository + attachment materialization for the
 * interactive actor host. The caller supplies the repository-preparation
 * timeout/abort signal; this module has no timer default.
 */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { ImmutableInteractiveAttachmentRef } from '../../../shared/types/durableInteractiveTurn';
import type { RepoReader } from '../../../shared/types/repoReader';
import {
  chatAttachmentKind,
  chatAttachmentTextPath,
  isChatDocumentKind,
} from '../../../shared/utils/chatAttachmentFiles';
import { extractAttachmentText, unreadableAttachmentText } from '../attachmentText';

const FILE_MODE = 0o600;

export type MaterializeInteractiveWorkspaceInput = Readonly<{
  /** Pinned SHA reader, or null when grounding is absent (empty workspace). */
  reader: RepoReader | null;
  destination: string;
  attachments: ReadonlyArray<ImmutableInteractiveAttachmentRef>;
  readAttachment: (
    attachment: ImmutableInteractiveAttachmentRef,
  ) => Promise<Buffer>;
  signal: AbortSignal;
}>;

function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    const reason =
      signal.reason instanceof Error
        ? signal.reason
        : new Error('Interactive workspace materialization aborted');
    throw reason;
  }
}

function normalizeRelativePath(relativePath: string): string {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (
    !normalized ||
    path.isAbsolute(normalized) ||
    normalized.split('/').some((part) => part === '..' || part === '')
  ) {
    throw new Error(
      `Interactive workspace path escapes destination: ${relativePath}`,
    );
  }
  return normalized;
}

function resolveUnderDestination(
  destination: string,
  relativePath: string,
): string {
  const normalized = normalizeRelativePath(relativePath);
  const target = path.resolve(destination, ...normalized.split('/'));
  const relative = path.relative(destination, target);
  if (
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(
      `Interactive workspace path escapes destination: ${relativePath}`,
    );
  }
  return target;
}

/**
 * Reject any symlink on the path from `destination` to `target` (inclusive of
 * existing ancestors). Prevents writing through planted links.
 */
async function assertNoSymlinkInPath(
  destination: string,
  target: string,
): Promise<void> {
  let current = path.resolve(destination);
  const relative = path.relative(current, path.resolve(target));
  if (
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(
      `Interactive workspace path escapes destination: ${target}`,
    );
  }
  const parts = relative.split(path.sep).filter(Boolean);
  for (const part of parts) {
    current = path.join(current, part);
    let stat;
    try {
      stat = await fs.lstat(current);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    if (stat.isSymbolicLink()) {
      throw new Error(
        `Interactive workspace path must not be a symlink: ${current}`,
      );
    }
  }
}

async function writeFileExclusive(
  destination: string,
  target: string,
  body: Buffer | string,
  signal: AbortSignal,
): Promise<void> {
  assertNotAborted(signal);
  await assertNoSymlinkInPath(destination, target);
  await fs.mkdir(path.dirname(target), { recursive: true });
  assertNotAborted(signal);
  await assertNoSymlinkInPath(destination, target);
  await fs.writeFile(target, body, { flag: 'wx', mode: FILE_MODE });
}

async function materializeRepository(
  reader: RepoReader,
  destination: string,
  signal: AbortSignal,
  dirPath = '',
): Promise<void> {
  assertNotAborted(signal);
  const entries = await reader.listDir(dirPath);
  for (const entry of entries) {
    assertNotAborted(signal);
    if (entry.name === '.git') continue;
    const relative = normalizeRelativePath(entry.path);
    if (entry.isFolder) {
      await materializeRepository(reader, destination, signal, relative);
      continue;
    }
    const content = await reader.readFile(relative);
    await writeFileExclusive(
      destination,
      resolveUnderDestination(destination, relative),
      content,
      signal,
    );
  }
}

async function materializeAttachment(
  destination: string,
  attachment: ImmutableInteractiveAttachmentRef,
  readAttachment: MaterializeInteractiveWorkspaceInput['readAttachment'],
  signal: AbortSignal,
): Promise<void> {
  assertNotAborted(signal);
  const bytes = await readAttachment(attachment);
  assertNotAborted(signal);
  if (bytes.byteLength !== attachment.sizeBytes) {
    throw new Error(
      `Attachment size mismatch for ${attachment.attachmentId}: expected ${attachment.sizeBytes}, got ${bytes.byteLength}`,
    );
  }
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== attachment.sha256) {
    throw new Error(
      `Attachment SHA-256 mismatch for ${attachment.attachmentId}`,
    );
  }

  const target = resolveUnderDestination(
    destination,
    attachment.materializedPath,
  );
  await writeFileExclusive(destination, target, bytes, signal);

  const kind = chatAttachmentKind(attachment.name, attachment.contentType);
  if (!isChatDocumentKind(kind)) return;

  // The prompt names the text copy, so one is written even when the file cannot be read.
  let text: string;
  try {
    text = await extractAttachmentText(kind, bytes);
  } catch (error) {
    console.warn(
      `[interactive] Failed to extract text from ${attachment.name}`,
      error instanceof Error ? error.message : error,
    );
    text = unreadableAttachmentText(attachment.name);
  }
  await writeFileExclusive(
    destination,
    resolveUnderDestination(
      destination,
      chatAttachmentTextPath(attachment.materializedPath, kind),
    ),
    text,
    signal,
  );
}

/**
 * Materialize a pinned repository tree and/or attachments into an attempt-local
 * directory. On any failure the destination directory is removed.
 */
export async function materializeInteractiveWorkspace(
  input: MaterializeInteractiveWorkspaceInput,
): Promise<void> {
  const { reader, destination, attachments, readAttachment, signal } = input;
  try {
    assertNotAborted(signal);
    await fs.mkdir(destination, { recursive: true });
    const destStat = await fs.lstat(destination);
    if (destStat.isSymbolicLink()) {
      throw new Error(
        `Interactive workspace destination must not be a symlink: ${destination}`,
      );
    }
    if (reader) {
      await materializeRepository(reader, destination, signal);
    }
    for (const attachment of attachments) {
      await materializeAttachment(
        destination,
        attachment,
        readAttachment,
        signal,
      );
    }
  } catch (error) {
    await fs.rm(destination, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}
