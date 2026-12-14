import { ApiFetchError } from './apiFetch';

/** HTTP status from a failed Interview load. Null when the request never finished. */
export function interviewLoadHttpStatus(error: unknown): number | null {
  if (error instanceof ApiFetchError) return error.status;
  return null;
}
