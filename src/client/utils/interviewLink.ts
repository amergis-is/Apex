/**
 * Direct link for one Interview. The string is built in the browser.
 * Nothing is stored and no server call is made.
 */
export function buildInterviewLink(id: string): string {
  return `${window.location.origin}/backlog/interview/${encodeURIComponent(id)}`;
}
