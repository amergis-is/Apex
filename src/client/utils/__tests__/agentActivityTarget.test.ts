import { activityStatusLine, withoutWorkspaceRoot } from '../../../shared/utils/agentActivity';

const THREAD = '/tmp/apex-interactive-thread/a60f0d70-55cd-4cc5-b9ae-bb408c288e63';

describe('withoutWorkspaceRoot', () => {
  it.each([
    [`${THREAD}/src/client/App.tsx`, 'src/client/App.tsx'],
    ['/agent/repos/Apex/src/client/App.tsx', 'src/client/App.tsx'],
    ['C:\\data\\a60f0d70-55cd-4cc5-b9ae-bb408c288e63\\src\\App.tsx', 'src\\App.tsx'],
    ['/tmp/apex-document-attempt-0ocWQt/src/client/App.tsx', 'src/client/App.tsx'],
    ['ls /tmp/apex-document-attempt-0ocWQt', 'ls .'],
    ['cd /agent/repos/Apex && npx jest', 'cd . && npx jest'],
    [`rg "x" ${THREAD}/src`, 'rg "x" src'],
    ['src/client/App.tsx', 'src/client/App.tsx'],
    ['https://example.com/a60f0d70-55cd-4cc5-b9ae-bb408c288e63/page', 'https://example.com/a60f0d70-55cd-4cc5-b9ae-bb408c288e63/page'],
  ])('cleans %s', (target, expected) => {
    expect(withoutWorkspaceRoot(target)).toBe(expected);
  });

  it('is null when only the root is left', () => {
    expect(withoutWorkspaceRoot(THREAD)).toBeNull();
    expect(withoutWorkspaceRoot('/agent/repos/Apex/')).toBeNull();
    expect(withoutWorkspaceRoot('/tmp/apex-document-attempt-0ocWQt')).toBeNull();
    expect(withoutWorkspaceRoot(undefined)).toBeNull();
  });
});

describe('activityStatusLine', () => {
  it('keeps the file name of a long path and the start of a long command', () => {
    const path = activityStatusLine('Reading files', `src/${'folder/'.repeat(20)}PlaybookCard.tsx`);
    expect(path).toMatch(/^Reading files: ….*\/PlaybookCard\.tsx$/);
    expect(activityStatusLine('Running', `npx jest ${'src/a.test.ts '.repeat(20)}`)).toMatch(/^Running: npx jest .*…$/);
  });

  it('leaves out a file pattern', () => {
    expect(activityStatusLine('Finding files', `${THREAD}/**/*.{ts,tsx}`)).toBe('Finding files');
  });
});
