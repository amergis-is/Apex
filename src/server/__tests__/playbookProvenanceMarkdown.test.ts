/**
 * Part 4 item #8: the provenance footer as Markdown, for a Cloud Agent pull request description.
 * The database is not used. The footer text is built from the provenance fields.
 */
jest.mock('../db/drizzle', () => ({ db: {} }));

import { playbookProvenanceMarkdown } from '../services/playbookProvenance';

const PROVENANCE = {
  playbookName: 'Release check',
  versionNumber: 3,
  runId: '9f1c2b3a-0000-4000-8000-000000000001',
  initiatorDisplayName: 'Ana Lee',
  runConsoleUrl: 'https://apex.example/playbooks/runs/9f1c2b3a-0000-4000-8000-000000000001',
};

describe('playbookProvenanceMarkdown', () => {
  it('names the Playbook with a link, the short run id, and the initiator', () => {
    expect(playbookProvenanceMarkdown(PROVENANCE)).toBe(
      '---\n*Automated by **Apex Playbook**: [Release check v3]'
      + '(https://apex.example/playbooks/runs/9f1c2b3a-0000-4000-8000-000000000001)'
      + ' · Run `9f1c2b3a` · Initiated by Ana Lee*',
    );
  });

  it('names the Playbook without a link when there is no public URL', () => {
    const text = playbookProvenanceMarkdown({ ...PROVENANCE, runConsoleUrl: null });

    expect(text).toContain('Apex Playbook**: Release check v3 ·');
    expect(text).not.toContain('](');
  });

  it('escapes Markdown characters in the name and the initiator', () => {
    const text = playbookProvenanceMarkdown({
      ...PROVENANCE,
      playbookName: 'Fix *all* [bugs]',
      initiatorDisplayName: 'Ana_Lee',
      runConsoleUrl: null,
    });

    expect(text).toContain('Fix \\*all\\* \\[bugs\\] v3');
    expect(text).toContain('Initiated by Ana\\_Lee*');
  });
});
