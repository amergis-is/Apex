import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { QaLabWorkItemBug } from '../../../shared/types/qaLab';
import { useAppShell } from '../../hooks/useAppShell';
import {
  useAdoCaseReview,
  useAdoGenerationCandidates,
  useCreateWorkItemBug,
  useDeleteAdoTestCases,
  useGenerateTestCasesForAdoWorkItem,
  useGenerateTestCasesForPrd,
  usePublishAdoTestSuite,
  useQaLabAssignableUsers,
  useQaLabWorkItemDetail,
  useQaLabWorkItems,
  useQaLabWorkItemStates,
  useWorkItemTestCases,
} from '../../hooks/useQaLab';
import { QaLabView } from '../QaLabView';

jest.mock('../../config/env', () => ({
  env: {
    VITE_ADO_ORG: 'org',
  },
}));

jest.mock('../../hooks/useAppShell', () => ({
  useAppShell: jest.fn(),
}));

jest.mock('../../hooks/useFeatureFlags', () => ({
  useFeatureFlag: () => false,
}));

jest.mock('../../hooks/useQaLab', () => {
  const actual = jest.requireActual<typeof import('../../hooks/useQaLab')>('../../hooks/useQaLab');
  return {
    ...actual,
    useQaLabWorkItems: jest.fn(),
    useQaLabWorkItemStates: jest.fn(),
    useWorkItemTestCases: jest.fn(),
    useQaLabWorkItemDetail: jest.fn(),
    useGenerateTestCasesForPrd: jest.fn(),
    useGenerateTestCasesForAdoWorkItem: jest.fn(),
    usePublishAdoTestSuite: jest.fn(),
    useDeleteAdoTestCases: jest.fn(),
    useAdoCaseReview: jest.fn(),
    useAdoGenerationCandidates: jest.fn(),
    useCreateWorkItemBug: jest.fn(),
    useQaLabAssignableUsers: jest.fn(),
    useSuiteRunStatuses: () => ({ data: undefined, isError: false }),
  };
});

const PBI_ITEM = {
  id: 4201,
  title: 'Timesheet approval flow',
  workItemType: 'Product Backlog Item',
  state: 'Active',
};

const TBI_ITEM = {
  id: 4202,
  title: 'Backfill approval index',
  workItemType: 'Technical Backlog Item',
  state: 'New',
};

const idleMutation = () => ({
  mutateAsync: jest.fn(),
  isPending: false,
  error: null,
});

let createBugMutateAsync: jest.Mock<
  Promise<QaLabWorkItemBug>,
  [{ title: string; description: string; assignedTo?: string; files: File[] }]
>;

beforeEach(() => {
  jest.clearAllMocks();

  createBugMutateAsync = jest.fn().mockResolvedValue({
    id: 9012,
    url: 'https://dev.azure.com/org/MaxView/_workitems/edit/9012',
    title: 'Index migration fails on empty table',
  });

  jest.mocked(useAppShell).mockReturnValue({
    can: (permission: string) => permission === 'interviews:manage',
  } as unknown as ReturnType<typeof useAppShell>);

  jest.mocked(useQaLabWorkItems).mockReturnValue({
    data: { items: [PBI_ITEM, TBI_ITEM], truncated: false },
    isLoading: false,
    isError: false,
    error: null,
  } as unknown as ReturnType<typeof useQaLabWorkItems>);

  jest.mocked(useQaLabWorkItemStates).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
  } as unknown as ReturnType<typeof useQaLabWorkItemStates>);

  jest.mocked(useWorkItemTestCases).mockReturnValue({
    data: { suites: [], sources: [], generation: null, externalSuite: null },
    isLoading: false,
    isError: false,
    error: null,
    refetch: jest.fn(),
  } as unknown as ReturnType<typeof useWorkItemTestCases>);

  jest.mocked(useQaLabWorkItemDetail).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
  } as unknown as ReturnType<typeof useQaLabWorkItemDetail>);

  jest.mocked(useGenerateTestCasesForPrd).mockReturnValue(
    idleMutation() as unknown as ReturnType<typeof useGenerateTestCasesForPrd>,
  );
  jest.mocked(useGenerateTestCasesForAdoWorkItem).mockReturnValue(
    idleMutation() as unknown as ReturnType<typeof useGenerateTestCasesForAdoWorkItem>,
  );
  jest.mocked(usePublishAdoTestSuite).mockReturnValue(
    idleMutation() as unknown as ReturnType<typeof usePublishAdoTestSuite>,
  );
  jest.mocked(useDeleteAdoTestCases).mockReturnValue(
    idleMutation() as unknown as ReturnType<typeof useDeleteAdoTestCases>,
  );
  jest.mocked(useAdoCaseReview).mockReturnValue({
    data: undefined,
  } as unknown as ReturnType<typeof useAdoCaseReview>);
  jest.mocked(useAdoGenerationCandidates).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: false,
    error: null,
  } as unknown as ReturnType<typeof useAdoGenerationCandidates>);
  jest.mocked(useQaLabAssignableUsers).mockReturnValue({
    data: { users: [] },
    isLoading: false,
    isError: false,
  } as unknown as ReturnType<typeof useQaLabAssignableUsers>);
  jest.mocked(useCreateWorkItemBug).mockReturnValue({
    mutateAsync: createBugMutateAsync,
    isPending: false,
    error: null,
  } as unknown as ReturnType<typeof useCreateWorkItemBug>);
});

describe('QaLabView Create bug button', () => {
  it('VT-01 (PBI-002 AC-0): opens QaLabCreateBugModal with inputs and focused title without sending a request when interviews:manage is granted', () => {
    render(<QaLabView project="MaxView" />);

    fireEvent.click(screen.getByTestId(`qa-lab-work-item-${PBI_ITEM.id}`));

    const openBtn = screen.getByTestId('qa-lab-create-bug-open');
    expect(openBtn).toHaveAttribute('aria-haspopup', 'dialog');

    fireEvent.click(openBtn);

    expect(screen.getByTestId('qa-lab-create-bug-modal')).toBeInTheDocument();
    const titleInput = screen.getByTestId('qa-lab-create-bug-title');
    expect(titleInput).toBeInTheDocument();
    expect(titleInput).toHaveFocus();
    expect(screen.getByTestId('qa-lab-create-bug-description')).toBeInTheDocument();
    expect(screen.getByTestId('qa-lab-create-bug-attach')).toBeInTheDocument();
    expect(createBugMutateAsync).not.toHaveBeenCalled();
  });

  it('VT-04 (PBI-002 AC-3): hides Create bug when interviews:manage is false while keeping existing action buttons', () => {
    jest.mocked(useAppShell).mockReturnValue({
      can: () => false,
    } as unknown as ReturnType<typeof useAppShell>);

    render(<QaLabView project="MaxView" />);

    fireEvent.click(screen.getByTestId(`qa-lab-work-item-${PBI_ITEM.id}`));

    expect(screen.queryByTestId('qa-lab-create-bug-open')).not.toBeInTheDocument();
    expect(screen.getByTestId('qa-lab-regenerate')).toBeInTheDocument();
  });

  it('VT-09 (PBI-003 AC-2): shows Create bug for a TBI with no generated test cases and creates the Bug under that work item id', async () => {
    render(<QaLabView project="MaxView" />);

    fireEvent.click(screen.getByTestId(`qa-lab-work-item-${TBI_ITEM.id}`));

    // TBI has canGenerate === false, so Generate button is absent, but Create bug is still shown.
    expect(screen.queryByTestId('qa-lab-regenerate')).not.toBeInTheDocument();
    const openBtn = screen.getByTestId('qa-lab-create-bug-open');
    expect(openBtn).toBeInTheDocument();

    fireEvent.click(openBtn);

    expect(useCreateWorkItemBug).toHaveBeenCalledWith('MaxView', TBI_ITEM.id);
    fireEvent.change(screen.getByTestId('qa-lab-create-bug-title'), {
      target: { value: 'Index migration fails on empty table' },
    });
    fireEvent.click(screen.getByTestId('qa-lab-create-bug-submit'));

    await waitFor(() => {
      expect(screen.getByTestId('qa-lab-create-bug-success')).toBeInTheDocument();
    });
    expect(createBugMutateAsync).toHaveBeenCalledWith({
      title: 'Index migration fails on empty table',
      description: '',
      files: [],
    });
    expect(screen.getByTestId('qa-lab-create-bug-success-id')).toHaveTextContent('Bug #9012');
  });
});
