import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { QaLabCaseRun as QaLabCaseRunRecord, QaLabCaseRunState, QaLabCaseRunStatus } from '../../../shared/types/qaLab';
import { QaLabCaseRun, suggestedOutcome } from '../QaLabCaseRun';
import { useCaseRun, useCaseRunActions, useQaLabAssignableUsers } from '../../hooks/useQaLab';

jest.mock('../../hooks/useQaLab', () => ({
  caseRunUrl: (suiteId: string, localCaseId: string) => `/api/interviews/ado-test-suites/${suiteId}/cases/${localCaseId}/run`,
  useCaseRun: jest.fn(),
  useCaseRunActions: jest.fn(),
  useQaLabAssignableUsers: jest.fn(),
}));

function mutation() {
  return { mutateAsync: jest.fn().mockResolvedValue(undefined), isPending: false, error: null as Error | null, reset: jest.fn() };
}

const run = (overrides: Partial<QaLabCaseRunRecord> = {}): QaLabCaseRunRecord => ({
  id: 'run-1',
  status: 'draft',
  outcome: null,
  comment: '',
  stepResults: [],
  attachments: [],
  bugs: [],
  adoRunUrl: null,
  publishedAt: null,
  updatedAt: '2026-11-05T10:00:00.000Z',
  ...overrides,
});

const runState = (overrides: Partial<QaLabCaseRunState> = {}): QaLabCaseRunState => ({
  steps: [
    { order: 1, action: 'Open the timesheet', expected: 'Timesheet shows' },
    { order: 2, action: 'Clock in', expected: 'Clock-in is saved' },
  ],
  adoTestCase: null,
  draft: null,
  changedSteps: [],
  lastPublished: null,
  ...overrides,
});

let actions: Record<'save' | 'attach' | 'removeAttachment' | 'createBug' | 'publish' | 'pause', ReturnType<typeof mutation>>;

function renderRun(state: QaLabCaseRunState) {
  jest.mocked(useCaseRun).mockReturnValue({ data: state, isLoading: false, error: null } as unknown as ReturnType<typeof useCaseRun>);
  render(<QaLabCaseRun project="MaxView" suiteId="suite-1" localCaseId="TC-1" open onClose={jest.fn()} />);
}

function failCaseAndOpenBugConfirm() {
  fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-step-2-fail'));
  fireEvent.change(screen.getByTestId('qa-lab-run-TC-1-step-2-comment'), { target: { value: 'Spinner never stops' } });
  fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-create-bug'));
}

beforeEach(() => {
  actions = {
    save: mutation(),
    attach: mutation(),
    removeAttachment: mutation(),
    createBug: mutation(),
    publish: mutation(),
    pause: mutation(),
  };
  jest.mocked(useCaseRunActions).mockReturnValue(actions as unknown as ReturnType<typeof useCaseRunActions>);
  jest.mocked(useQaLabAssignableUsers).mockReturnValue({
    data: {
      users: [
        { name: 'Ada Lovelace', email: 'ada@example.com' },
        { name: 'Grace Hopper', email: 'grace@example.com' },
      ],
    },
    isLoading: false,
    isError: false,
  } as unknown as ReturnType<typeof useQaLabAssignableUsers>);
});

describe('QaLabCaseRun', () => {
  it('suggests Failed when a step fails and Passed only when every step passes', () => {
    const steps = (outcomes: Array<'passed' | 'failed' | null>) =>
      new Map(outcomes.map((outcome, index) => [index, { order: index, outcome, comment: '' }]));
    expect(suggestedOutcome([0, 1], steps(['passed', 'failed']))).toBe('failed');
    expect(suggestedOutcome([0, 1], steps(['passed', null]))).toBeNull();
    expect(suggestedOutcome([0, 1], steps(['passed', 'passed']))).toBe('passed');
  });

  it('runs a case before it is published and says the results go with it on publish', () => {
    renderRun(runState());

    expect(screen.getByTestId('qa-lab-run-TC-1-unpublished').textContent).toMatch(/when you publish/);
    expect(screen.getByTestId('qa-lab-run-TC-1-step-1-pass')).toBeInTheDocument();
    expect(screen.getByTestId('qa-lab-run-TC-1-case-attach')).toBeInTheDocument();
    expect(screen.queryByTestId('qa-lab-run-TC-1-publish')).toBeNull();
  });

  it('asks before creating the Bug, after the failure has a comment', async () => {
    renderRun(runState());

    fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-step-2-fail'));
    expect(screen.getByTestId('qa-lab-run-TC-1-case-fail').getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByTestId('qa-lab-run-TC-1-create-bug')).toBeNull();

    fireEvent.change(screen.getByTestId('qa-lab-run-TC-1-step-2-comment'), { target: { value: 'Spinner never stops' } });
    fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-create-bug'));
    expect(screen.getByTestId('qa-lab-run-TC-1-bug-confirm').textContent).toMatch(/linked to the Test Case when you publish/);
    expect(actions.createBug.mutateAsync).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-bug-submit'));
    await waitFor(() => expect(actions.createBug.mutateAsync).toHaveBeenCalled());
    expect(actions.save.mutateAsync).toHaveBeenCalledWith({
      outcome: 'failed',
      comment: '',
      stepResults: [{ order: 2, outcome: 'failed', comment: 'Spinner never stops' }],
    });
  });

  it('creates the Bug with the person chosen in Assign to', async () => {
    renderRun(runState());
    failCaseAndOpenBugConfirm();

    const assignee = screen.getByTestId('qa-lab-run-TC-1-bug-assignee');
    expect(assignee).toHaveValue('');
    fireEvent.change(assignee, { target: { value: 'grace@example.com' } });
    fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-bug-submit'));

    await waitFor(() => expect(actions.createBug.mutateAsync).toHaveBeenCalledWith({ assignedTo: 'grace@example.com' }));
  });

  it('creates the Bug unassigned when Assign to is left on Unassigned', async () => {
    renderRun(runState());
    failCaseAndOpenBugConfirm();

    fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-bug-submit'));

    await waitFor(() => expect(actions.createBug.mutateAsync).toHaveBeenCalledWith(undefined));
  });

  it('lets the tester set Assign to back to Unassigned and create the Bug again after a refusal', async () => {
    actions.createBug.mutateAsync.mockRejectedValueOnce(new Error('TF401232: assignee not accepted'));
    renderRun(runState());
    failCaseAndOpenBugConfirm();

    fireEvent.change(screen.getByTestId('qa-lab-run-TC-1-bug-assignee'), { target: { value: 'ada@example.com' } });
    fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-bug-submit'));
    await waitFor(() => expect(actions.createBug.mutateAsync).toHaveBeenCalledWith({ assignedTo: 'ada@example.com' }));
    // The confirm panel stays open after a refusal, with the choice intact.
    expect(screen.getByTestId('qa-lab-run-TC-1-bug-assignee')).toHaveValue('ada@example.com');

    fireEvent.change(screen.getByTestId('qa-lab-run-TC-1-bug-assignee'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-bug-submit'));
    await waitFor(() => expect(actions.createBug.mutateAsync).toHaveBeenLastCalledWith(undefined));
  });

  it('shows a note and keeps Create Bug available when the people list fails to load', () => {
    jest.mocked(useQaLabAssignableUsers).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    } as unknown as ReturnType<typeof useQaLabAssignableUsers>);
    renderRun(runState());
    failCaseAndOpenBugConfirm();

    expect(screen.getByTestId('qa-lab-run-TC-1-bug-assignee-error')).toBeInTheDocument();
    expect(screen.getByTestId('qa-lab-run-TC-1-bug-submit')).not.toBeDisabled();
  });

  it('publishes on its own once the case is in Azure DevOps', async () => {
    renderRun(runState({ adoTestCase: { id: 600, url: 'https://ado.example/600' } }));

    expect(screen.getByTestId('qa-lab-run-TC-1-case-link')).toHaveAttribute('href', 'https://ado.example/600');
    fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-step-1-pass'));
    fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-step-2-pass'));
    expect(screen.getByTestId('qa-lab-run-TC-1-case-pass').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-publish'));

    await waitFor(() => expect(actions.publish.mutateAsync).toHaveBeenCalled());
    expect(actions.save.mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'passed' }));
  });

  it('links files to Apex, notes changed steps, and lists Bugs and the last run', () => {
    renderRun(runState({
      changedSteps: [2],
      draft: run({
        outcome: 'failed',
        comment: 'Broken',
        attachments: [{ id: 'file-1', fileName: 'screen.png', size: 3, stepOrder: 1 }],
        bugs: [{ id: 777, url: 'https://ado.example/777', title: 'Failed: Clock in', linkedToTestCase: false }],
      }),
      lastPublished: run({ status: 'published', outcome: 'passed', adoRunUrl: 'https://ado.example/run/900', publishedAt: '2026-11-04T10:00:00.000Z' }),
    }));

    expect(screen.getByTestId('qa-lab-run-TC-1-step-1-file-file-1'))
      .toHaveAttribute('href', '/api/interviews/ado-test-suites/suite-1/cases/TC-1/run/attachments/file-1');
    expect(screen.getByTestId('qa-lab-run-TC-1-changed').textContent).toMatch(/Step 2 changed/);
    expect(screen.getByTestId('qa-lab-run-TC-1-bug-777')).toHaveAttribute('href', 'https://ado.example/777');
    expect(screen.getByTestId('qa-lab-run-TC-1-last-link')).toHaveAttribute('href', 'https://ado.example/run/900');
  });

  describe('with run status on', () => {
    const inAdo = { adoTestCase: { id: 600, url: 'https://ado.example/600' } };
    const status = (overrides: Partial<QaLabCaseRunStatus> = {}): QaLabCaseRunStatus => ({
      localCaseId: 'TC-1', status: 'active', label: 'Active', runnable: true, runUrl: null,
      testCaseUrl: 'https://ado.example/600', ...overrides,
    });
    const onClose = jest.fn();

    function renderStatusRun(state: QaLabCaseRunState, runStatus: QaLabCaseRunStatus | null) {
      jest.mocked(useCaseRun).mockReturnValue({ data: state, isLoading: false, error: null } as unknown as ReturnType<typeof useCaseRun>);
      render(
        <QaLabCaseRun project="MaxView" suiteId="suite-1" localCaseId="TC-1" open onClose={onClose} statusEnabled runStatus={runStatus} />,
      );
    }

    beforeEach(() => onClose.mockReset());

    it('saves, pauses, and closes the panel', async () => {
      renderStatusRun(runState(inAdo), status());
      expect(screen.getByTestId('qa-lab-run-TC-1-pause')).toBeDisabled();

      fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-step-1-pass'));
      fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-pause'));

      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(actions.save.mutateAsync).toHaveBeenCalled();
      expect(actions.pause.mutateAsync).toHaveBeenCalled();
      expect(actions.publish.mutateAsync).not.toHaveBeenCalled();
    });

    it('finishes the run with a final result only', async () => {
      renderStatusRun(runState(inAdo), status());
      expect(screen.getByTestId('qa-lab-run-TC-1-publish')).toHaveTextContent('Finish run');
      expect(screen.getByTestId('qa-lab-run-TC-1-publish')).toBeDisabled();

      fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-case-pass'));
      fireEvent.click(screen.getByTestId('qa-lab-run-TC-1-publish'));
      await waitFor(() => expect(actions.publish.mutateAsync).toHaveBeenCalled());
    });

    it('locks a finished case until a new run starts', () => {
      renderStatusRun(runState(inAdo), status({ status: 'pass', label: 'Pass' }));

      expect(screen.getByTestId('qa-lab-run-TC-1-finished')).toBeInTheDocument();
      expect(screen.getByTestId('qa-lab-run-TC-1-case-fail')).toBeDisabled();
      expect(screen.getByTestId('qa-lab-run-TC-1-case-comment')).toBeDisabled();
      expect(screen.queryByTestId('qa-lab-run-TC-1-pause')).toBeNull();
      expect(screen.queryByTestId('qa-lab-run-TC-1-publish')).toBeNull();
    });

    it('links a failed update to the run in Azure DevOps and keeps the results', () => {
      actions.publish.error = new Error('Azure DevOps could not update this run.');
      renderStatusRun(
        runState({ ...inAdo, draft: run({ comment: 'Half done', adoRunUrl: 'https://ado.example/run/900' }) }),
        status({ status: 'resume', label: 'Resume' }),
      );

      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getByTestId('qa-lab-run-error-link-TC-1')).toHaveAttribute('href', 'https://ado.example/run/900');
      expect(screen.getByTestId('qa-lab-run-TC-1-case-comment')).toHaveValue('Half done');
    });

    it('offers no pause before the case is in Azure DevOps', () => {
      renderStatusRun(runState(), null);
      expect(screen.queryByTestId('qa-lab-run-TC-1-pause')).toBeNull();
    });
  });
});
