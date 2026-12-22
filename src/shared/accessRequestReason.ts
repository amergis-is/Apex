export const ACCESS_REQUEST_REASON_MIN_LENGTH = 1;
export const ACCESS_REQUEST_REASON_MAX_LENGTH = 500;

export function normalizeAccessRequestReason(text: string): string {
  return text.trim();
}

export function getAccessRequestReasonLength(text: string): number {
  return Array.from(text).length;
}

export function isValidAccessRequestReason(text: string): boolean {
  const normalized = normalizeAccessRequestReason(text);
  const length = getAccessRequestReasonLength(normalized);
  return length >= ACCESS_REQUEST_REASON_MIN_LENGTH && length <= ACCESS_REQUEST_REASON_MAX_LENGTH;
}
