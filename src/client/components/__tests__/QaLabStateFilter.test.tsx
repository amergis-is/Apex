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
    title: 'Checkout fails with a card error',
    workItemType: 'Bug',
    state: 'Active',
    assignedTo: null,
  },
  {
    id: 2,
    title: 'Approve timesheet',
    workItemType: 'Product Backlog Item',
    state: 'New',
    assignedTo: null,
  },
  {
    id: 3,
    title: 'Onboarding',
    workItemType: 'Epic',
    state: 'In Progress',
    assignedTo: null,
  },
];

const STATES_BY_TYPE = {
  Epic: ['In Progress', 'New'],
  Feature: ['New'],
  'Product Backlog Item': ['Active', 'New'],
  'Technical Backlog Item': ['New'],
  Bug: ['Active', 'In Test', 'New'],
};

const PRODUCTION_ISSUE_ITEM = {
  id: 4,
  title: 'Login outage',
  workItemType: 'Production Issue',
  state: 'New',
  assignedTo: null,
};

function mockItemsWithProductionIssue() {
  jest.mocked(useQaLabWorkItems).mockReturnValue({
    data: { items: [...ITEMS, PRODUCTION_ISSUE_ITEM], truncated: false },
    isLoading: false,
    isError: false,
    error: null,
  } as unknown as ReturnType<typeof useQaLabWorkItems>);
}

function mockStatesWithProductionIssue() {
  jest.mocked(useQaLabWorkItemStates).mockReturnValue({
    data: {
      statesByType: { ...STATES_BY_TYPE, 'Production Issue': ['Investigating', 'New'] },
    },
    isLoading: false,
    isError: false,
    error: null,
  } as unknown as ReturnType<typeof useQaLabWorkItemStates>);
}

function mockStatesError() {
  jest.mocked(useQaLabWorkItemStates).mockReturnValue({
    data: undefined,
    isLoading: false,
    isError: true,
    error: new Error('states failed'),
  } as unknown as ReturnType<typeof useQaLabWorkItemStates>);
}

const idleMutation = () => ({ mutateAsync: jest.fn(), isPending: false, error: null });

function optionLabels(testId: string): (string | null)[] {
  return Array.from(screen.getByTestId(testId).querySelectorAll('option')).map(
    (option) => option.textContent,
  );
}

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
    data: { statesByType: STATES_BY_TYPE },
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

describe('QaLabView State filter from allowed states', () => {
  it('offers a Bug state that no loaded Bug has, and shows an empty list when it is selected', () => {
    render(<QaLabView project="MaxView" />);

    fireEvent.change(screen.getByTestId('qa-lab-filter-work-item-type'), {
      target: { value: 'Bug' },
    });
    expect(optionLabels('qa-lab-filter-work-item-state')).toEqual([
      'All states',
      'Active',
      'In Test',
      'New',
    ]);

    fireEvent.change(screen.getByTestId('qa-lab-filter-work-item-state'), {
      target: { value: 'In Test' },
    });
    expect(screen.queryByTestId('qa-lab-work-item-1')).toBeNull();
    expect(screen.getByText('No matching work items.')).toBeInTheDocument();
  });

  it('lists each allowed state once when All types is selected', () => {
    render(<QaLabView project="MaxView" />);

    expect(optionLabels('qa-lab-filter-work-item-state')).toEqual([
      'All states',
      'Active',
      'In Progress',
      'In Test',
      'New',
    ]);
  });

  it('does not offer a state that Azure DevOps does not allow for the selected type', () => {
    render(<QaLabView project="MaxView" />);

    fireEvent.change(screen.getByTestId('qa-lab-filter-work-item-type'), {
      target: { value: 'Feature' },
    });

    expect(optionLabels('qa-lab-filter-work-item-state')).toEqual(['All states', 'New']);
  });

  it('shows no notice when the allowed states loaded', () => {
    render(<QaLabView project="MaxView" />);

    expect(screen.queryByTestId('qa-lab-work-item-states-warning')).toBeNull();
  });

  it('shows a notice and falls back to the states on the loaded items when the allowed states fail', () => {
    jest.mocked(useQaLabWorkItemStates).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error('states failed'),
    } as unknown as ReturnType<typeof useQaLabWorkItemStates>);

    render(<QaLabView project="MaxView" />);

    expect(screen.getByTestId('qa-lab-work-item-states-warning')).toHaveTextContent(
      'Could not load all states.',
    );
    expect(optionLabels('qa-lab-filter-work-item-state')).toEqual([
      'All states',
      'Active',
      'In Progress',
      'New',
    ]);

    fireEvent.change(screen.getByTestId('qa-lab-filter-work-item-type'), {
      target: { value: 'Bug' },
    });
    expect(optionLabels('qa-lab-filter-work-item-state')).toEqual(['All states', 'Active']);
  });

  it('offers only All states when the allowed states fail and no items are loaded', () => {
    jest.mocked(useQaLabWorkItemStates).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error('states failed'),
    } as unknown as ReturnType<typeof useQaLabWorkItemStates>);
    jest.mocked(useQaLabWorkItems).mockReturnValue({
      data: { items: [], truncated: false },
      isLoading: false,
      isError: false,
      error: null,
    } as unknown as ReturnType<typeof useQaLabWorkItems>);

    render(<QaLabView project="MaxView" />);

    expect(screen.getByTestId('qa-lab-work-item-states-warning')).toBeInTheDocument();
    expect(optionLabels('qa-lab-filter-work-item-state')).toEqual(['All states']);
  });

  it('lists Production Issues with All types selected', () => {
    mockItemsWithProductionIssue();
    mockStatesWithProductionIssue();

    render(<QaLabView project="MaxView" />);

    expect(screen.getByTestId('qa-lab-work-item-4')).toHaveTextContent('Production Issue');
    expect(screen.getByTestId('qa-lab-work-item-4')).toHaveTextContent('Login outage');
  });

  it('filters by Production Issue type and offers every allowed Production Issue state', () => {
    mockItemsWithProductionIssue();
    mockStatesWithProductionIssue();

    render(<QaLabView project="MaxView" />);

    fireEvent.change(screen.getByTestId('qa-lab-filter-work-item-type'), {
      target: { value: 'Production Issue' },
    });
    expect(screen.getByTestId('qa-lab-work-item-4')).toBeInTheDocument();
    expect(screen.queryByTestId('qa-lab-work-item-1')).toBeNull();
    expect(optionLabels('qa-lab-filter-work-item-state')).toEqual([
      'All states',
      'Investigating',
      'New',
    ]);

    fireEvent.change(screen.getByTestId('qa-lab-filter-work-item-state'), {
      target: { value: 'Investigating' },
    });
    expect(screen.queryByTestId('qa-lab-work-item-4')).toBeNull();
    expect(screen.getByText('No matching work items.')).toBeInTheDocument();
  });

  it('still lists Production Issues when the allowed states fail', () => {
    mockItemsWithProductionIssue();
    mockStatesError();

    render(<QaLabView project="MaxView" />);

    fireEvent.change(screen.getByTestId('qa-lab-filter-work-item-type'), {
      target: { value: 'Production Issue' },
    });
    expect(screen.getByTestId('qa-lab-work-item-4')).toBeInTheDocument();
    expect(optionLabels('qa-lab-filter-work-item-state')).toEqual(['All states', 'New']);
  });

  it('loads the other types without an error when the project has no Production Issue type', () => {
    render(<QaLabView project="MaxView" />);

    expect(screen.getByTestId('qa-lab-work-item-1')).toBeInTheDocument();
    expect(optionLabels('qa-lab-filter-work-item-type')).toContain('Production Issue');
    expect(screen.queryByTestId('qa-lab-work-item-states-warning')).toBeNull();
  });

  it('does not show Create bug for a Production Issue', () => {
    jest.mocked(useAppShell).mockReturnValue({
      can: (permission: string) => permission === 'interviews:manage',
    } as unknown as ReturnType<typeof useAppShell>);
    mockItemsWithProductionIssue();
    mockStatesWithProductionIssue();

    render(<QaLabView project="MaxView" />);
    fireEvent.click(screen.getByTestId('qa-lab-work-item-4'));

    expect(screen.queryByTestId('qa-lab-create-bug-open')).toBeNull();
  });
});
