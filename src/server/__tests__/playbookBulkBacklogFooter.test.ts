/**
 * Part 4 item #8: the bulk backlog path (`create-ado-items`) appends the Playbook provenance footer
 * to the Epic, Feature, and PBI descriptions it creates.
 */
const createBacklogItemsInADO = jest.fn();
jest.mock('../services/azureDevOps', () => ({
  AzureDevOpsService: jest.fn().mockImplementation(() => ({
    createBacklogItemsInADO,
  })),
}));

const provenanceHtmlForRun = jest.fn();
jest.mock('../services/playbookProvenance', () => ({
  provenanceHtmlForRun: (...args: unknown[]) => provenanceHtmlForRun(...args),
}));
jest.mock('../services/designDocService', () => ({ reviewDesignDoc: jest.fn() }));
jest.mock('../services/prdService', () => ({ reviewPrd: jest.fn() }));
jest.mock('../services/playbookSteps/stepRuns', () => ({ completeStepRun: jest.fn().mockResolvedValue(undefined) }));

import { executeApexActionStep } from '../services/playbookSteps/apexActionAdapter';
import type { PlaybookStepExecutionContext } from '../services/playbookSteps/stepRuns';

const FOOTER = '<hr><p><em>Automated by <strong>Apex Playbook</strong></em></p>';

function context(): PlaybookStepExecutionContext {
  return {
    runId: 'run-1',
    stepRunId: 'step-run-1',
    stepId: 'create',
    project: 'MaxView',
    initiatorUserId: 'user-1',
    config: {
      operation: 'create-ado-items',
      parameters: {
        epic: { id: 'epic-1', title: 'Fix the exception' },
        features: [{ id: 'feature-1', title: 'Retry the upload' }],
        pbis: [{ id: 'pbi-1', parentId: 'feature-1', title: 'Add a retry' }],
      },
    },
  } as unknown as PlaybookStepExecutionContext;
}

beforeEach(() => {
  jest.clearAllMocks();
  provenanceHtmlForRun.mockResolvedValue(FOOTER);
  createBacklogItemsInADO.mockResolvedValue({
    epicAdoId: 7,
    epicAdoUrl: 'https://dev.example/7',
    featureMap: { 'feature-1': 8 },
    pbiMap: { 'pbi-1': 9 },
  });
});

describe('create-ado-items provenance footer', () => {
  it('builds the footer for the run that creates the items', async () => {
    await executeApexActionStep(context());

    expect(provenanceHtmlForRun).toHaveBeenCalledWith('run-1');
  });

  it('passes the footer to the bulk create so every item carries it', async () => {
    await executeApexActionStep(context());

    expect(createBacklogItemsInADO).toHaveBeenCalledWith(
      { id: 'epic-1', title: 'Fix the exception' },
      [{ id: 'feature-1', title: 'Retry the upload' }],
      [{ id: 'pbi-1', parentId: 'feature-1', title: 'Add a retry' }],
      FOOTER,
    );
  });
});
