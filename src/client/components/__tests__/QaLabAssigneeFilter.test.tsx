import { fireEvent, render, screen } from '@testing-library/react';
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

const ITEMS = [
  {
    id: 1,
    title: 'Approve timesheet',
    workItemType: 'Product Backlog Item',
    state: 'Active',
    assignedTo: 'Ada Lovelace',
  },
  {
    id: 2,
    title: 'Export timesheet',
    workItemType: 'Product Backlog Item',
    state: 'Active',
    assignedTo: 'Grace Hopper',
  },
  {
    id: 3,
    title: 'Archive timesheet',
    workItemType: 'Product Backlog Item',
    state: 'New',
    assignedTo: null,
  },
];

const idleMutation = () => ({ mutateAsync: jest.fn(), isPending: false, error: null });

beforeEach(() => {
  jest.clearAllMocks();

  jest.mocked(useAppShell).mockReturnValue({
    can: () => false,
  } as unknown as ReturnType<typeof useAppShell>);
  jest.mocked(useQaLabWorkItems).mockReturnValue({
    data: { items: ITEMS, truncated: false },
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
    data: undefined,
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
  jest.mocked(useCreateWorkItemBug).mockReturnValue(
    idleMutation() as unknown as ReturnType<typeof useCreateWorkItemBug>,
  );
  jest.mocked(useQaLabAssignableUsers).mockReturnValue({
    data: { users: [] },
    isLoading: false,
    isError: false,
  } as unknown as ReturnType<typeof useQaLabAssignableUsers>);
});

describe('QaLabView assignee filter', () => {
  it('lists each assignee once, plus Everyone and Unassigned', () => {
    render(<QaLabView project="MaxView" />);

    const select = screen.getByTestId('qa-lab-filter-work-item-assignee');
    const labels = Array.from(select.querySelectorAll('option')).map((option) => option.textContent);
    expect(labels).toEqual(['Everyone', 'Unassigned', 'Ada Lovelace', 'Grace Hopper']);
  });

  it('shows only the items assigned to the chosen person', () => {
    render(<QaLabView project="MaxView" />);

    fireEvent.change(screen.getByTestId('qa-lab-filter-work-item-assignee'), {
      target: { value: 'Grace Hopper' },
    });

    expect(screen.queryByTestId('qa-lab-work-item-1')).toBeNull();
    expect(screen.getByTestId('qa-lab-work-item-2')).toBeInTheDocument();
    expect(screen.queryByTestId('qa-lab-work-item-3')).toBeNull();
  });

  it('shows only unassigned items when Unassigned is chosen', () => {
    render(<QaLabView project="MaxView" />);

    fireEvent.change(screen.getByTestId('qa-lab-filter-work-item-assignee'), {
      target: { value: '__unassigned__' },
    });

    expect(screen.queryByTestId('qa-lab-work-item-1')).toBeNull();
    expect(screen.queryByTestId('qa-lab-work-item-2')).toBeNull();
    expect(screen.getByTestId('qa-lab-work-item-3')).toBeInTheDocument();
  });

  it('combines the assignee filter with the state filter', () => {
    render(<QaLabView project="MaxView" />);

    fireEvent.change(screen.getByTestId('qa-lab-filter-work-item-state'), {
      target: { value: 'New' },
    });
    fireEvent.change(screen.getByTestId('qa-lab-filter-work-item-assignee'), {
      target: { value: 'Ada Lovelace' },
    });

    expect(screen.getByText('No matching work items.')).toBeInTheDocument();
  });
});
