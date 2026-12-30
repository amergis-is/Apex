import { useCallback, useMemo, useState } from 'react';
import type { ChatAttachment } from '../../shared/types/chat';
import {
  chatAttachmentContentType,
  chatAttachmentKind,
  unsupportedAttachmentMessage,
} from '../../shared/utils/chatAttachmentFiles';

export const MAX_CHAT_ATTACHMENTS = 5;
export const MAX_CHAT_ATTACHMENT_BYTES = 1024 * 1024;
export const MAX_CHAT_ATTACHMENT_TOTAL_BYTES = 4 * 1024 * 1024;

function makeAttachmentId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFile<T extends string | ArrayBuffer>(
  start: (reader: FileReader) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as T);
    reader.onerror = () => reject(reader.error);
    start(reader);
  });
}

async function readBase64(file: File): Promise<string> {
  const dataUrl = await readFile<string>((reader) => reader.readAsDataURL(file));
  return dataUrl.split(',')[1] ?? '';
}

/** Excel on Windows saves "CSV" in the Windows character set and "Unicode Text" as UTF-16. */
async function readText(file: File): Promise<string> {
  const bytes = new Uint8Array(
    await readFile<ArrayBuffer>((reader) => reader.readAsArrayBuffer(file)),
  );
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function useChatAttachments() {
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  const totalAttachmentBytes = useMemo(
    () => attachments.reduce((sum, attachment) => sum + attachment.size, 0),
    [attachments],
  );

  const addFiles = useCallback(async (fileList: FileList | File[] | null) => {
    const files = Array.from(fileList ?? []);
    if (files.length === 0) return;

    const remainingSlots = MAX_CHAT_ATTACHMENTS - attachments.length;
    if (remainingSlots <= 0) {
      setAttachmentError(`You can attach up to ${MAX_CHAT_ATTACHMENTS} files.`);
      return;
    }

    const selectedFiles = files.slice(0, remainingSlots);
    const nextAttachments: ChatAttachment[] = [];
    let nextTotalBytes = totalAttachmentBytes;
    let error: string | null = files.length > remainingSlots
      ? `Only ${remainingSlots} more file${remainingSlots === 1 ? '' : 's'} can be attached.`
      : null;

    for (const file of selectedFiles) {
      const type = file.type || 'text/plain';
      const kind = chatAttachmentKind(file.name, type);
      if (kind === null) {
        error = unsupportedAttachmentMessage(file.name);
        continue;
      }

      if (file.size > MAX_CHAT_ATTACHMENT_BYTES) {
        error = `${file.name} is larger than ${formatAttachmentSize(MAX_CHAT_ATTACHMENT_BYTES)}.`;
        continue;
      }

      if (nextTotalBytes + file.size > MAX_CHAT_ATTACHMENT_TOTAL_BYTES) {
        error = `Attachments can total up to ${formatAttachmentSize(MAX_CHAT_ATTACHMENT_TOTAL_BYTES)}.`;
        continue;
      }

      let content: string;
      try {
        content = kind === 'text' ? await readText(file) : await readBase64(file);
      } catch {
        error = `${file.name} could not be opened. Close it in other programs and try again.`;
        continue;
      }
      // Decoding can change the length of a text file, and the server checks the size it receives.
      const size = kind === 'text' ? new TextEncoder().encode(content).length : file.size;
      if (size > MAX_CHAT_ATTACHMENT_BYTES) {
        error = `${file.name} is larger than ${formatAttachmentSize(MAX_CHAT_ATTACHMENT_BYTES)}.`;
        continue;
      }

      nextAttachments.push({
        id: makeAttachmentId(),
        name: file.name,
        type: chatAttachmentContentType(file.name, type),
        size,
        content,
        encoding: kind === 'text' ? undefined : 'base64',
      });
      nextTotalBytes += size;
    }

    if (nextAttachments.length > 0) {
      setAttachments((prev) => [...prev, ...nextAttachments]);
    }
    setAttachmentError(error);
  }, [attachments.length, totalAttachmentBytes]);

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((attachment) => attachment.id !== id));
    setAttachmentError(null);
  }, []);

  const clearAttachments = useCallback(() => {
    setAttachments([]);
    setAttachmentError(null);
  }, []);

  const addTextAttachments = useCallback((files: Array<{ name: string; content: string; type?: string }>) => {
    if (files.length === 0) return;

    const remainingSlots = MAX_CHAT_ATTACHMENTS - attachments.length;
    if (remainingSlots <= 0) {
      setAttachmentError(`You can attach up to ${MAX_CHAT_ATTACHMENTS} files.`);
      return;
    }

    const selected = files.slice(0, remainingSlots);
    const nextAttachments: ChatAttachment[] = [];
    let nextTotalBytes = totalAttachmentBytes;
    let error: string | null = files.length > remainingSlots
      ? `Only ${remainingSlots} more file${remainingSlots === 1 ? '' : 's'} can be attached.`
      : null;

    for (const file of selected) {
      const content = file.content;
      const size = new TextEncoder().encode(content).length;
      if (size > MAX_CHAT_ATTACHMENT_BYTES) {
        error = `${file.name} is larger than ${formatAttachmentSize(MAX_CHAT_ATTACHMENT_BYTES)}.`;
        continue;
      }
      if (nextTotalBytes + size > MAX_CHAT_ATTACHMENT_TOTAL_BYTES) {
        error = `Attachments can total up to ${formatAttachmentSize(MAX_CHAT_ATTACHMENT_TOTAL_BYTES)}.`;
        continue;
      }
      nextAttachments.push({
        id: makeAttachmentId(),
        name: file.name,
        type: file.type ?? 'text/markdown',
        size,
        content,
      });
      nextTotalBytes += size;
    }

    if (nextAttachments.length > 0) {
      setAttachments((prev) => [...prev, ...nextAttachments]);
    }
    setAttachmentError(error);
  }, [attachments.length, totalAttachmentBytes]);

  return {
    attachments,
    attachmentError,
    addFiles,
    addTextAttachments,
    removeAttachment,
    clearAttachments,
  };
}
