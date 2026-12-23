import { buildInterviewLink } from '../interviewLink';
import { parseDocumentDeepLink } from '../documentProjectDeepLink';

describe('buildInterviewLink', () => {
  it('DoD-0 VT-01 returns the same direct link for the same Interview id', () => {
    const first = buildInterviewLink('abc');
    const second = buildInterviewLink('abc');

    expect(first).toBe(second);
    expect(first).toBe(`${window.location.origin}/backlog/interview/abc`);
    expect(first.includes('?')).toBe(false);
  });

  it('VT-01 matches parseDocumentDeepLink as an interview with the same id', () => {
    const link = buildInterviewLink('abc');
    const path = new URL(link).pathname;

    expect(parseDocumentDeepLink(path)).toEqual({
      kind: 'interview',
      id: 'abc',
      guardedView: 'backlog',
    });
  });

  it('VT-01 encodes special characters in the Interview id', () => {
    const link = buildInterviewLink('a b/c');

    expect(link).toBe(`${window.location.origin}/backlog/interview/${encodeURIComponent('a b/c')}`);
    expect(parseDocumentDeepLink(new URL(link).pathname)?.id).toBe('a b/c');
  });
});
