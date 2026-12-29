import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { QaLabCaseRunStatus } from '../../../shared/types/qaLab';
import { useAppShell } from '../../hooks/useAppShell';
import { useFeatureFlag } from '../../hooks/useFeatureFlags';
import * as qaLab from '../../hooks/useQaLab';
import { QaLabView } from '../QaLabView';

jest.mock('../../config/env', () => ({ env: { VITE_ADO_ORG: 'org' } }));
jest.mock('../../hooks/useAppShell', () => ({ useAppShell: jest.fn() }));
jest.mock('../../hooks/useFeatureFlags', () => ({ useFeatureFlag: jest.fn() }));
jest.mock('../../hooks/useQaLab');
jest.mock('../QaLabCaseComments', () => ({ QaLabCaseComments: () => null }));
jest.mock('../QaLabCaseRun', () => ({
  QaLabCaseRun: ({ open }: { open: boolean }) => (open ? <div {...{ 'data-testid': 'run-panel' }} /> : null),
}));

const testCase = (id: string) => ({
  id,
  title: `Case ${id}`,
  preconditions: [],
  testData: {},
  steps: [{ order: 1, action: 'Open', expected: 'Shows' }],
  businessRules: [],
});

const status = (localCaseId: string, overrides: Partial<QaLabCaseRunStatus> = {}): QaLabCaseRunStatus => ({
  localCaseId,
  status: 'active',
  label: 'Active',
  runnable: true,
  runUrl: null,
  testCaseUrl: 'https://ado.example/600',
  ...overrides,
});

const resume = { mutateAsync: jest.fn(), isPending: false };
const startNew = { mutateAsync: jest.fn(), isPending: false };

function setHook(name: keyof typeof qaLab, value: unknown) {
  (qaLab[name] as unknown as jest.Mock).mockReturnValue(value);
}

function renderSuite(
  statuses: QaLabCaseRunStatus[],
  { enabled = true, canManage = true, isError = false }: { enabled?: boolean; canManage?: boolean; isError?: boolean } = {},
) {
  jest.mocked(useFeatureFlag).mockReturnValue(enabled);
  jest.mocked(useAppShell).mockReturnValue({
    can: (permission: string) => canManage || permission !== 'interviews:manage',
  } as unknown as ReturnType<typeof useAppShell>);
  setHook('useSuiteRunStatuses', {
    data: enabled && !isError ? new Map(statuses.map((entry) => [entry.localCaseId, entry])) : undefined,
    isError,
  });
  render(<QaLabView project="MaxView" />);
  fireEvent.click(screen.getByTestId('qa-lab-work-item-1'));
}

beforeEach(() => {
  resume.mutateAsync.mockReset().mockResolvedValue(undefined);
  startNew.mutateAsync.mockReset().mockResolvedValue(undefined);
  const mutation = { mutate: jest.fn(), mutateAsync: jest.fn(), isPending: false, error: null };
  const query = { data: undefined, isLoading: false, isError: false, error: null, refetch: jest.fn() };
  for (const name of [
    'useGenerateTestCasesForPrd', 'useGenerateTestCasesForAdoWorkItem', 'usePublishAdoTestSuite',
    'useDeleteAdoTestCases', 'useCreateWorkItemBug',
  ] as const) setHook(name, mutation);
  for (const name of [
    'useQaLabWorkItemDetail', 'useQaLabWorkItemStates', 'useAdoCaseReview', 'useAdoGenerationCandidates', 'useQaLabAssignableUsers',
  ] as const) setHook(name, query);
  setHook('useStartCaseRun', { resume, startNew });
  setHook('useQaLabWorkItems', {
    ...query,
    data: {
      items: [{ id: 1, title: 'Approve timesheet', workItemType: 'Product Backlog Item', state: 'Active', assignedTo: '' }],
      truncated: false,
    },
  });
  setHook('useWorkItemTestCases', {
    ...query,
    data: {
      workItemId: 1,
      totalCases: 2,
      sources: [],
      generation: null,
      suites: [{ pbiId: 'PBI-1', pbiTitle: 'Approve timesheet', testCases: [testCase('TC-1'), testCase('TC-2')] }],
      externalSuite: {
        id: 'suite-1',
        status: 'ready',
        publishedCases: [{ localCaseId: 'TC-1', adoTestCaseId: 600, adoTestCaseUrl: 'https://ado.example/600' }],
      },
    },
  });
});

describe('QA Lab run status', () => {
  it('shows a status on every collapsed case, Active when nothing is recorded', () => {
    renderSuite([status('TC-1')]);

    expect(screen.getByTestId('qa-lab-case-toggle-TC-1')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('qa-lab-run-status-TC-1')).toHaveTextContent('Active');
    expect(screen.getByTestId('qa-lab-run-status-TC-2')).toHaveTextContent('Active');
  });

  it('runs an active case from the collapsed row', async () => {
    renderSuite([status('TC-1')]);
    fireEvent.click(screen.getByTestId('qa-lab-run-action-TC-1'));

    expect(await screen.findByTestId('run-panel')).toBeInTheDocument();
    expect(resume.mutateAsync).not.toHaveBeenCalled();
    expect(startNew.mutateAsync).not.toHaveBeenCalled();
  });

  it('resumes an unfinished case, and offers no other way into the run', async () => {
    renderSuite([status('TC-1', { status: 'resume', label: 'Resume' })]);
    fireEvent.click(screen.getByTestId('qa-lab-case-toggle-TC-1'));
    expect(screen.queryByTestId('qa-lab-run-TC-1-open')).toBeNull();

    fireEvent.click(screen.getByTestId('qa-lab-run-action-TC-1'));
    expect(await screen.findByTestId('run-panel')).toBeInTheDocument();
    expect(resume.mutateAsync).toHaveBeenCalledTimes(1);
  });

  it.each([['pass', 'Pass'], ['fail', 'Fail'], ['other', 'Blocked']] as const)('starts a new run after %s', async (state, label) => {
    renderSuite([status('TC-1', { status: state, label })]);
    expect(screen.getByTestId('qa-lab-run-status-TC-1')).toHaveTextContent(label);
    expect(screen.getByTestId('qa-lab-run-action-TC-1')).toHaveTextContent('Start new run');

    fireEvent.click(screen.getByTestId('qa-lab-run-action-TC-1'));
    expect(await screen.findByTestId('run-panel')).toBeInTheDocument();
    expect(startNew.mutateAsync).toHaveBeenCalledTimes(1);
  });

  it('resumes results saved in Apex without reading Azure DevOps', async () => {
    renderSuite([status('TC-2', { status: 'resume', label: 'Resume', local: true, testCaseUrl: '' })]);
    fireEvent.click(screen.getByTestId('qa-lab-run-action-TC-2'));

    expect(await screen.findByTestId('run-panel')).toBeInTheDocument();
    expect(resume.mutateAsync).not.toHaveBeenCalled();
  });

  it('shows a result saved in Apex with no button for a new run', () => {
    renderSuite([status('TC-2', { status: 'pass', label: 'Pass', local: true, testCaseUrl: '' })]);

    expect(screen.getByTestId('qa-lab-run-status-TC-2')).toHaveTextContent('Pass');
    expect(screen.queryByTestId('qa-lab-run-action-TC-2')).toBeNull();
  });

  it('shows the error with a link to the paused run, and leaves the panel closed', async () => {
    resume.mutateAsync.mockRejectedValue(new Error('Azure DevOps could not update this run.'));
    renderSuite([status('TC-1', { status: 'resume', label: 'Resume', runUrl: 'https://ado.example/run/900' })]);
    fireEvent.click(screen.getByTestId('qa-lab-run-action-TC-1'));

    expect(await screen.findByTestId('qa-lab-run-error-TC-1')).toHaveTextContent('could not update this run');
    expect(screen.getByTestId('qa-lab-run-error-link-TC-1')).toHaveAttribute('href', 'https://ado.example/run/900');
    expect(screen.queryByTestId('run-panel')).toBeNull();
  });

  it('shows the status but no run controls to a user who cannot run tests', () => {
    renderSuite([status('TC-1')], { canManage: false });
    fireEvent.click(screen.getByTestId('qa-lab-case-toggle-TC-1'));

    expect(screen.getByTestId('qa-lab-run-status-TC-1')).toBeInTheDocument();
    expect(screen.queryByTestId('qa-lab-run-action-TC-1')).toBeNull();
    expect(screen.queryByTestId('qa-lab-run-TC-1-open')).toBeNull();
  });

  it('says the status is not available when it cannot be read', () => {
    renderSuite([], { isError: true });

    expect(screen.getByTestId('qa-lab-run-status-TC-1')).toHaveTextContent('Status not available');
    expect(screen.getByTestId('qa-lab-run-status-TC-2')).toHaveTextContent('Status not available');
    expect(screen.queryByTestId('qa-lab-run-action-TC-1')).toBeNull();
  });

  it('keeps the current view while the flag is off', async () => {
    renderSuite([], { enabled: false, canManage: false });
    expect(screen.queryByTestId('qa-lab-run-status-TC-1')).toBeNull();
    expect(screen.queryByTestId('qa-lab-run-action-TC-1')).toBeNull();

    fireEvent.click(screen.getByTestId('qa-lab-case-toggle-TC-1'));
    fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-open'));
    await waitFor(() => expect(screen.getByTestId('run-panel')).toBeInTheDocument());
  });
});
