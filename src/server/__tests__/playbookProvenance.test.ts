/**
 * The provenance footer on Playbook writes: the HTML, the run console link, and the lookup that
 * fills it in. A failed lookup returns no footer rather than failing the write.
 */
const mockLimit = jest.fn();
const mockFindFirst = jest.fn();

jest.mock('../db/drizzle', () => {
  const chain: Record<string, unknown> = {};
  chain.from = () => chain;
  chain.innerJoin = () => chain;
  chain.where = () => chain;
  chain.limit = (...args: unknown[]) => mockLimit(...args);
  return {
    db: {
      select: () => chain,
      query: { appUsers: { findFirst: (...args: unknown[]) => mockFindFirst(...args) } },
    },
  };
});

import {
  loadPlaybookProvenance,
  playbookProvenanceHtml,
  playbookRunConsoleUrl,
  provenanceHtmlForRun,
} from '../services/playbookProvenance';

const RUN_ID = '9f1c2b3a-0000-4000-8000-000000000001';
const ORIGINAL_PUBLIC_URL = process.env.PUBLIC_APP_URL;
const ORIGINAL_APEX_URL = process.env.APEX_URL;

beforeEach(() => {
  jest.clearAllMocks();
  process.env.PUBLIC_APP_URL = 'https://apex.example.com/';
  delete process.env.APEX_URL;
});

afterAll(() => {
  if (ORIGINAL_PUBLIC_URL === undefined) delete process.env.PUBLIC_APP_URL;
  else process.env.PUBLIC_APP_URL = ORIGINAL_PUBLIC_URL;
  if (ORIGINAL_APEX_URL === undefined) delete process.env.APEX_URL;
  else process.env.APEX_URL = ORIGINAL_APEX_URL;
});

describe('playbookRunConsoleUrl', () => {
  it('builds the run link from the public URL without a trailing slash', () => {
    expect(playbookRunConsoleUrl(RUN_ID, { PUBLIC_APP_URL: 'https://apex.example.com//' })).toBe(
      `https://apex.example.com/playbooks/runs/${RUN_ID}`,
    );
  });

  it('falls back to APEX_URL', () => {
    expect(playbookRunConsoleUrl(RUN_ID, { APEX_URL: 'https://apex.internal' })).toBe(
      `https://apex.internal/playbooks/runs/${RUN_ID}`,
    );
  });

  it('returns null when no public URL is configured', () => {
    expect(playbookRunConsoleUrl(RUN_ID, {})).toBeNull();
  });
});

describe('playbookProvenanceHtml', () => {
  const base = {
    playbookName: 'Triage bug',
    versionNumber: 3,
    runId: RUN_ID,
    initiatorDisplayName: 'Maurice Talbot',
  };

  it('names the playbook, version, short run id and initiator, with a link to the run', () => {
    const html = playbookProvenanceHtml({
      ...base,
      runConsoleUrl: `https://apex.example.com/playbooks/runs/${RUN_ID}`,
    });

    expect(html.startsWith('<hr>')).toBe(true);
    expect(html).toContain('Automated by <strong>Apex Playbook</strong>');
    expect(html).toContain(`<a href="https://apex.example.com/playbooks/runs/${RUN_ID}">Triage bug v3</a>`);
    expect(html).toContain('Run <code>9f1c2b3a</code>');
    expect(html).toContain('Initiated by Maurice Talbot');
  });

  it('omits the link when there is no run console URL', () => {
    const html = playbookProvenanceHtml({ ...base, runConsoleUrl: null });

    expect(html).not.toContain('<a ');
    expect(html).toContain('Triage bug v3');
  });

  it('escapes names so they cannot inject markup', () => {
    const html = playbookProvenanceHtml({
      ...base,
      playbookName: '<script>x</script>',
      initiatorDisplayName: 'Ada & "Bob"',
      runConsoleUrl: null,
    });

    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt; v3');
    expect(html).toContain('Initiated by Ada &amp; &quot;Bob&quot;');
  });
});

describe('loadPlaybookProvenance', () => {
  it('returns null when the run does not exist', async () => {
    mockLimit.mockResolvedValueOnce([]);

    await expect(loadPlaybookProvenance(RUN_ID)).resolves.toBeNull();
  });

  it('loads the playbook name, pinned version and initiator name', async () => {
    mockLimit.mockResolvedValueOnce([
      { playbookName: 'Triage bug', versionNumber: 2, initiatorUserId: 'oid-1' },
    ]);
    mockFindFirst.mockResolvedValueOnce({ displayName: '  Maurice Talbot ' });

    await expect(loadPlaybookProvenance(RUN_ID)).resolves.toEqual({
      playbookName: 'Triage bug',
      versionNumber: 2,
      runId: RUN_ID,
      initiatorDisplayName: 'Maurice Talbot',
      runConsoleUrl: `https://apex.example.com/playbooks/runs/${RUN_ID}`,
    });
  });

  it('falls back to a generic initiator name when the user has no display name', async () => {
    mockLimit.mockResolvedValueOnce([
      { playbookName: 'Triage bug', versionNumber: 2, initiatorUserId: 'oid-1' },
    ]);
    mockFindFirst.mockResolvedValueOnce(null);

    const provenance = await loadPlaybookProvenance(RUN_ID);

    expect(provenance?.initiatorDisplayName).toBe('an Apex user');
  });
});

describe('provenanceHtmlForRun', () => {
  it('returns an empty string when the run is missing', async () => {
    mockLimit.mockResolvedValueOnce([]);

    await expect(provenanceHtmlForRun(RUN_ID)).resolves.toBe('');
  });

  it('returns the footer when the run is found', async () => {
    mockLimit.mockResolvedValueOnce([
      { playbookName: 'Triage bug', versionNumber: 1, initiatorUserId: 'oid-1' },
    ]);
    mockFindFirst.mockResolvedValueOnce({ displayName: 'Maurice Talbot' });

    const html = await provenanceHtmlForRun(RUN_ID);

    expect(html).toContain('Automated by <strong>Apex Playbook</strong>');
  });

  it('logs and returns an empty string when the lookup fails, so the write still goes ahead', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockLimit.mockRejectedValueOnce(new Error('connection reset'));

    await expect(provenanceHtmlForRun(RUN_ID)).resolves.toBe('');
    expect(warn).toHaveBeenCalledWith(
      '[playbook] could not load provenance for the footer',
      expect.stringContaining('connection reset'),
    );
    warn.mockRestore();
  });
});
