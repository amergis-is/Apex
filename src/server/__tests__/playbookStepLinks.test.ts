import { PLAYBOOK_CONNECTORS, playbookConnectorOperation } from '../../shared/types/playbookConnectors';
import {
  connectorResponseLinks,
  extractRecordLinks,
  RECORD_LINK_INSTRUCTION,
  validStepLinks,
} from '../services/playbookSteps/stepLinks';

const ADO = 'https://dev.azure.com/acme/Web';
const links = (response: unknown, integration = 'github', operation = 'rest-write') =>
  connectorResponseLinks(JSON.stringify(response), playbookConnectorOperation(integration, operation));

describe('connectorResponseLinks', () => {
  it.each([
    ['github', 'create-issue', { number: 7, url: 'https://github.com/a/b/issues/7' }, 'Issue #7'],
    ['github', 'create-pull-request', { url: 'https://github.com/a/b/pull/9' }, 'Pull request #9'],
    ['github', 'post-comment', { url: 'https://github.com/a/b/issues/7#issuecomment-1' }, 'Comment on #7'],
    ['github', 'create-release', { tagName: 'v2', url: 'https://github.com/a/b/releases/tag/untagged-1' }, 'Release v2'],
    ['github', 'dispatch-workflow', { workflow: 'deploy.yml', url: 'https://github.com/a/b/actions/workflows/deploy.yml' }, 'Workflow deploy.yml'],
    ['azure-devops', 'create-work-item', { id: 12, url: `${ADO}/_workitems/edit/12` }, 'Work item #12'],
    ['azure-devops', 'post-comment', { workItemId: 12, url: `${ADO}/_workitems/edit/12` }, 'Comment on work item #12'],
    ['azure-devops', 'create-pull-request', { url: `${ADO}/_git/api/pullrequest/9` }, 'Pull request #9'],
  ])('links what %s %s wrote', (integration, operation, response, label) => {
    expect(links(response, integration, operation)).toEqual([{ label, url: response.url }]);
  });

  it('uses the web address of a REST response, not its API address', () => {
    expect(links({ url: 'https://api.github.com/repos/a/b/issues/7', html_url: 'https://github.com/a/b/issues/7' }))
      .toEqual([{ label: 'Issue #7', url: 'https://github.com/a/b/issues/7' }]);
    expect(links({ url: `${ADO}/_apis/wit/workItems/12`, _links: { html: { href: `${ADO}/_workitems/edit/12` } } }, 'azure-devops'))
      .toEqual([{ label: 'Work item #12', url: `${ADO}/_workitems/edit/12` }]);
    expect(links({ pullRequestId: 9, url: `${ADO}/_apis/git/x`, repository: { webUrl: `${ADO}/_git/api` } }, 'azure-devops'))
      .toEqual([{ label: 'Pull request #9', url: `${ADO}/_git/api/pullrequest/9` }]);
  });

  it('keeps an unknown kind of record for a write, but not for a read', () => {
    const page = { html_url: 'https://github.com/a/b/milestone/1' };
    expect(links(page)).toEqual([{ label: 'Open the record', url: page.html_url }]);
    expect(links(page, 'github', 'rest-get')).toEqual([]);
  });

  it('uses every link a handler returns, once', () => {
    const url = (n: number) => `https://github.com/a/b/issues/${n}`;
    expect(links({ issueUrl: url(1), links: [1, 2].map((n) => ({ label: `Issue #${n}`, url: url(n) })) }, 'github', 'create-issue-set'))
      .toHaveLength(2);
  });

  it('only declares labels on operations that write', () => {
    const labelled = PLAYBOOK_CONNECTORS.flatMap((connector) => connector.operations).filter((operation) => operation.linkLabel);
    expect(labelled.every((operation) => operation.access === 'write')).toBe(true);
  });
});

describe('extractRecordLinks', () => {
  it('reads the listed records and ignores other addresses and the instruction itself', () => {
    const reply = [
      'I read https://github.com/a/b/issues/1.',
      '- RECORD: Follow-up issue | https://github.com/a/b/issues/8',
      '**RECORD:** Bug 12 | <' + ADO + '/_workitems/edit/12>',
    ].join('\n');
    expect(extractRecordLinks(reply)).toEqual([
      { label: 'Follow-up issue', url: 'https://github.com/a/b/issues/8' },
      { label: 'Bug 12', url: `${ADO}/_workitems/edit/12` },
    ]);
    expect(extractRecordLinks(RECORD_LINK_INSTRUCTION)).toEqual([]);
  });
});

describe('validStepLinks', () => {
  it('drops unsafe links and limits the list', () => {
    expect(validStepLinks([{ label: 'x', url: 'javascript:alert(1)' }, { label: '', url: 'https://a.test' }, null])).toEqual([]);
    expect(validStepLinks(Array.from({ length: 80 }, (_, n) => ({ label: 'x', url: `https://a.test/${n}` })))).toHaveLength(50);
  });
});
