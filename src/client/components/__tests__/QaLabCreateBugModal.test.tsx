import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  QA_LAB_BUG_MAX_ATTACHMENTS,
  QA_LAB_BUG_MAX_ATTACHMENT_BYTES,
  QA_LAB_BUG_MAX_DESCRIPTION_LENGTH,
  QA_LAB_BUG_MAX_TITLE_LENGTH,
  type QaLabWorkItemBug,
} from '../../../shared/types/qaLab';
import {
  QaLabCreateBugError,
  useCreateWorkItemBug,
  useQaLabAssignableUsers,
} from '../../hooks/useQaLab';
import { QaLabCreateBugModal } from '../QaLabCreateBugModal';

jest.mock('../../hooks/useQaLab', () => {
  const actual = jest.requireActual<typeof import('../../hooks/useQaLab')>('../../hooks/useQaLab');
  return {
    ...actual,
    useCreateWorkItemBug: jest.fn(),
    useQaLabAssignableUsers: jest.fn(),
  };
});

interface MockMutation {
  mutateAsync: jest.Mock<Promise<QaLabWorkItemBug>, [{ title: string; description: string; assignedTo?: string; files: File[] }]>;
  isPending: boolean;
  error: QaLabCreateBugError | null;
}

function makeMutation(overrides: Partial<MockMutation> = {}): MockMutation {
  return {
    mutateAsync: jest.fn().mockResolvedValue({
      id: 9012,
      url: 'https://dev.azure.com/org/proj/_workitems/edit/9012',
      title: 'Broken checkout',
    }),
    isPending: false,
    error: null,
    ...overrides,
  };
}

function makeFile(name: string, size: number, type = 'text/plain'): File {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

let mockMutation: MockMutation;

beforeEach(() => {
  mockMutation = makeMutation();
  jest.mocked(useCreateWorkItemBug).mockReturnValue(
    mockMutation as unknown as ReturnType<typeof useCreateWorkItemBug>,
  );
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

describe('QaLabCreateBugModal', () => {
  it('assigns the Bug to the chosen person', async () => {
    render(
      <QaLabCreateBugModal
        project="MaxView"
        workItemId={4201}
        workItemTitle="Timesheet approval flow"
        onClose={jest.fn()}
      />,
    );

    const assignee = screen.getByTestId('qa-lab-create-bug-assignee');
    expect(assignee).toHaveValue('');
    expect(assignee).toHaveTextContent('Unassigned');

    fireEvent.change(screen.getByTestId('qa-lab-create-bug-title'), {
      target: { value: 'Totals are wrong' },
    });
    fireEvent.change(assignee, { target: { value: 'grace@example.com' } });
    fireEvent.submit(screen.getByTestId('qa-lab-create-bug-form'));

    await waitFor(() => {
      expect(mockMutation.mutateAsync).toHaveBeenCalledWith({
        title: 'Totals are wrong',
        description: '',
        assignedTo: 'grace@example.com',
        files: [],
      });
    });
  });

  it('lets the user create the Bug unassigned when people fail to load', () => {
    jest.mocked(useQaLabAssignableUsers).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
    } as unknown as ReturnType<typeof useQaLabAssignableUsers>);

    render(
      <QaLabCreateBugModal
        project="MaxView"
        workItemId={4201}
        workItemTitle="Timesheet approval flow"
        onClose={jest.fn()}
      />,
    );

    expect(screen.getByTestId('qa-lab-create-bug-assignee-error')).toBeInTheDocument();
    expect(screen.getByTestId('qa-lab-create-bug-submit')).not.toBeDisabled();
  });

  it('VT-02 (PBI-002 AC-1): portals to document.body, sets dialog metadata, focuses title on open, and traps Tab focus', () => {
    const onClose = jest.fn();
    const { container } = render(
      <QaLabCreateBugModal
        project="MaxView"
        workItemId={4201}
        workItemTitle="Timesheet approval flow"
        onClose={onClose}
      />,
    );

    expect(container.firstChild).toBeNull();

    const dialog = screen.getByTestId('qa-lab-create-bug-modal');
    expect(dialog.parentElement?.parentElement).toBe(document.body);
    expect(dialog).toHaveAttribute('role', 'dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'qa-lab-create-bug-heading');

    expect(document.getElementById('qa-lab-create-bug-heading')).toHaveTextContent('Create bug');
    expect(dialog).toHaveTextContent('Child of #4201 · Timesheet approval flow');

    const titleInput = screen.getByTestId('qa-lab-create-bug-title');
    expect(titleInput).toHaveFocus();
    expect(titleInput).toHaveAttribute('maxLength', String(QA_LAB_BUG_MAX_TITLE_LENGTH));
    expect(titleInput).toHaveAttribute('aria-required', 'true');
    expect(screen.getByTestId('qa-lab-create-bug-description')).toHaveAttribute(
      'maxLength',
      String(QA_LAB_BUG_MAX_DESCRIPTION_LENGTH),
    );

    // Focus trap: Shift+Tab from first focusable wraps to last; Tab from last wraps to first
    const closeBtn = screen.getByTestId('qa-lab-create-bug-close');
    const submitBtn = screen.getByTestId('qa-lab-create-bug-submit');

    closeBtn.focus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(submitBtn).toHaveFocus();

    submitBtn.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(closeBtn).toHaveFocus();
  });

  it('VT-03 (PBI-002 AC-2): overlay click never closes, Escape closes only when idle and stops propagation', () => {
    const onClose = jest.fn();
    const outerKeyDown = jest.fn();
    document.addEventListener('keydown', outerKeyDown);

    try {
      const { rerender } = render(
        <QaLabCreateBugModal
          project="MaxView"
          workItemId={4201}
          workItemTitle="Timesheet approval flow"
          onClose={onClose}
        />,
      );

      // Overlay click never closes
      fireEvent.click(screen.getByTestId('qa-lab-create-bug-overlay'));
      expect(onClose).not.toHaveBeenCalled();

      // Escape closes when idle and stops propagation
      fireEvent.keyDown(screen.getByTestId('qa-lab-create-bug-title'), { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(outerKeyDown).not.toHaveBeenCalled();

      // Escape does NOT close when pending
      onClose.mockClear();
      mockMutation = makeMutation({ isPending: true });
      jest.mocked(useCreateWorkItemBug).mockReturnValue(
        mockMutation as unknown as ReturnType<typeof useCreateWorkItemBug>,
      );
      rerender(
        <QaLabCreateBugModal
          project="MaxView"
          workItemId={4201}
          workItemTitle="Timesheet approval flow"
          onClose={onClose}
        />,
      );

      fireEvent.keyDown(screen.getByTestId('qa-lab-create-bug-modal'), { key: 'Escape' });
      expect(onClose).not.toHaveBeenCalled();
      expect(outerKeyDown).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', outerKeyDown);
    }
  });

  it('VT-05 (PBI-002 Edge e): blocks empty/whitespace title, shows alert error, and clears on next keystroke', () => {
    render(
      <QaLabCreateBugModal
        project="MaxView"
        workItemId={4201}
        workItemTitle="Timesheet approval flow"
        onClose={jest.fn()}
      />,
    );

    const titleInput = screen.getByTestId('qa-lab-create-bug-title');
    fireEvent.change(titleInput, { target: { value: '   ' } });
    fireEvent.submit(screen.getByTestId('qa-lab-create-bug-form'));

    const err = screen.getByTestId('qa-lab-create-bug-title-error');
    expect(err).toHaveAttribute('role', 'alert');
    expect(err).toHaveTextContent('Title is required');
    expect(titleInput).toHaveAttribute('aria-invalid', 'true');
    expect(titleInput).toHaveAttribute('aria-describedby', 'qa-lab-create-bug-title-error');
    expect(mockMutation.mutateAsync).not.toHaveBeenCalled();

    fireEvent.change(titleInput, { target: { value: 'A' } });
    expect(screen.queryByTestId('qa-lab-create-bug-title-error')).toBeNull();
    expect(titleInput).not.toHaveAttribute('aria-invalid');
  });

  it('VT-06 (PBI-003 AC-0): adds attachments via file picker and drag-and-drop, and removes chips', () => {
    render(
      <QaLabCreateBugModal
        project="MaxView"
        workItemId={4201}
        workItemTitle="Timesheet approval flow"
        onClose={jest.fn()}
      />,
    );

    const attachBtn = screen.getByTestId('qa-lab-create-bug-attach');
    expect(attachBtn).toHaveAttribute('aria-label', 'Add attachments');

    const fileInput = screen.getByTestId('qa-lab-create-bug-file-input');
    const first = makeFile('trace.log', 1024);
    fireEvent.change(fileInput, { target: { files: [first] } });

    expect(screen.getByTestId('qa-lab-create-bug-file-0')).toHaveTextContent('trace.log');

    const second = makeFile('shot.png', 2048, 'image/png');
    fireEvent.drop(attachBtn, { dataTransfer: { files: [second] } });

    expect(screen.getByTestId('qa-lab-create-bug-file-1')).toHaveTextContent('shot.png');

    const removeFirst = screen.getByTestId('qa-lab-create-bug-file-remove-0');
    expect(removeFirst).toHaveAttribute('aria-label', 'Remove trace.log');
    fireEvent.click(removeFirst);

    expect(screen.getByTestId('qa-lab-create-bug-file-0')).toHaveTextContent('shot.png');
    expect(screen.queryByTestId('qa-lab-create-bug-file-1')).toBeNull();
  });

  it('VT-07 (PBI-003 AC-1): refuses empty, >10MB, and >20 files without losing existing state', () => {
    render(
      <QaLabCreateBugModal
        project="MaxView"
        workItemId={4201}
        workItemTitle="Timesheet approval flow"
        onClose={jest.fn()}
      />,
    );

    const titleInput = screen.getByTestId('qa-lab-create-bug-title');
    const descInput = screen.getByTestId('qa-lab-create-bug-description');
    const fileInput = screen.getByTestId('qa-lab-create-bug-file-input');

    fireEvent.change(titleInput, { target: { value: 'Save fails' } });
    fireEvent.change(descInput, { target: { value: 'Steps to reproduce' } });

    const valid = makeFile('good.txt', 500);
    fireEvent.change(fileInput, { target: { files: [valid] } });

    // Empty file refused
    fireEvent.change(fileInput, { target: { files: [makeFile('zero.txt', 0)] } });
    const fileErr = screen.getByTestId('qa-lab-create-bug-file-error');
    expect(fileErr).toHaveAttribute('aria-live', 'polite');
    expect(fileErr).toHaveTextContent('zero.txt');
    expect(screen.queryByTestId('qa-lab-create-bug-file-1')).toBeNull();

    // > 10 MB file refused
    fireEvent.change(fileInput, {
      target: { files: [makeFile('huge.bin', QA_LAB_BUG_MAX_ATTACHMENT_BYTES + 1)] },
    });
    expect(screen.getByTestId('qa-lab-create-bug-file-error')).toHaveTextContent('huge.bin');
    expect(screen.queryByTestId('qa-lab-create-bug-file-1')).toBeNull();

    // Fill to 20 files, then 21st refused
    const remaining = Array.from({ length: QA_LAB_BUG_MAX_ATTACHMENTS - 1 }, (_, i) =>
      makeFile(`f${i + 2}.txt`, 100),
    );
    fireEvent.change(fileInput, { target: { files: remaining } });
    expect(screen.getByTestId(`qa-lab-create-bug-file-${QA_LAB_BUG_MAX_ATTACHMENTS - 1}`)).toBeInTheDocument();

    fireEvent.change(fileInput, { target: { files: [makeFile('overflow.txt', 100)] } });
    expect(screen.getByTestId('qa-lab-create-bug-file-error')).toHaveTextContent('overflow.txt');
    expect(screen.queryByTestId(`qa-lab-create-bug-file-${QA_LAB_BUG_MAX_ATTACHMENTS}`)).toBeNull();

    // Existing form inputs stay intact
    expect(titleInput).toHaveValue('Save fails');
    expect(descInput).toHaveValue('Steps to reproduce');
    expect(screen.getByTestId('qa-lab-create-bug-file-0')).toHaveTextContent('good.txt');
  });

  it('VT-08 (PBI-003 AC-3): pending state disables all controls and shows progress text', () => {
    const { rerender } = render(
      <QaLabCreateBugModal
        project="MaxView"
        workItemId={4201}
        workItemTitle="Timesheet approval flow"
        onClose={jest.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId('qa-lab-create-bug-file-input'), {
      target: { files: [makeFile('a.txt', 10)] },
    });

    mockMutation = makeMutation({ isPending: true });
    jest.mocked(useCreateWorkItemBug).mockReturnValue(
      mockMutation as unknown as ReturnType<typeof useCreateWorkItemBug>,
    );
    rerender(
      <QaLabCreateBugModal
        project="MaxView"
        workItemId={4201}
        workItemTitle="Timesheet approval flow"
        onClose={jest.fn()}
      />,
    );

    expect(screen.getByTestId('qa-lab-create-bug-title')).toBeDisabled();
    expect(screen.getByTestId('qa-lab-create-bug-description')).toBeDisabled();
    expect(screen.getByTestId('qa-lab-create-bug-attach')).toBeDisabled();
    expect(screen.getByTestId('qa-lab-create-bug-file-input')).toBeDisabled();
    expect(screen.getByTestId('qa-lab-create-bug-file-remove-0')).toBeDisabled();
    expect(screen.getByTestId('qa-lab-create-bug-cancel')).toBeDisabled();
    expect(screen.getByTestId('qa-lab-create-bug-close')).toBeDisabled();

    const submit = screen.getByTestId('qa-lab-create-bug-submit');
    expect(submit).toBeDisabled();
    expect(submit).toHaveTextContent('Creating…');
    expect(screen.getByTestId('qa-lab-create-bug-modal')).toHaveTextContent(
      'Creating bug in Azure DevOps…',
    );
  });

  it('VT-10 (PBI-003 No-answer b): unknown error shows alert banner, https parent link, Create anyway, and retries same input', async () => {
    const file = makeFile('evidence.png', 400, 'image/png');
    mockMutation = makeMutation({
      error: new QaLabCreateBugError('Bad gateway', 'unknown', 502),
    });
    jest.mocked(useCreateWorkItemBug).mockReturnValue(
      mockMutation as unknown as ReturnType<typeof useCreateWorkItemBug>,
    );

    render(
      <QaLabCreateBugModal
        project="MaxView"
        workItemId={4201}
        workItemTitle="Timesheet approval flow"
        parentWorkItemUrl="https://dev.azure.com/org/proj/_workitems/edit/4201"
        onClose={jest.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId('qa-lab-create-bug-title'), {
      target: { value: 'Timeout on save' },
    });
    fireEvent.change(screen.getByTestId('qa-lab-create-bug-description'), {
      target: { value: 'Clicked Save twice' },
    });
    fireEvent.change(screen.getByTestId('qa-lab-create-bug-file-input'), {
      target: { files: [file] },
    });

    const banner = screen.getByTestId('qa-lab-create-bug-unknown');
    expect(banner).toHaveAttribute('role', 'alert');
    expect(banner).toHaveTextContent('Azure DevOps did not answer. The Bug may already exist.');

    const parentLink = screen.getByTestId('qa-lab-create-bug-parent-link');
    expect(parentLink).toHaveAttribute(
      'href',
      'https://dev.azure.com/org/proj/_workitems/edit/4201',
    );
    expect(parentLink).toHaveAttribute('target', '_blank');
    expect(parentLink).toHaveAttribute('rel', 'noreferrer');
    expect(parentLink).toHaveTextContent('Check #4201 in Azure DevOps');

    const submit = screen.getByTestId('qa-lab-create-bug-submit');
    expect(submit).toHaveTextContent('Create anyway');

    fireEvent.click(submit);
    await waitFor(() => {
      expect(mockMutation.mutateAsync).toHaveBeenCalledWith({
        title: 'Timeout on save',
        description: 'Clicked Save twice',
        files: [file],
      });
    });
  });

  it('VT-11 (PBI-004 AC-0): rejected/forbidden/invalid error shows verbatim message, keeps Create label and form state', async () => {
    const verbatim = 'TF401320: Rule Error for field Severity. <script>alert(1)</script>';
    mockMutation = makeMutation({
      error: new QaLabCreateBugError(verbatim, 'rejected', 422),
    });
    jest.mocked(useCreateWorkItemBug).mockReturnValue(
      mockMutation as unknown as ReturnType<typeof useCreateWorkItemBug>,
    );

    render(
      <QaLabCreateBugModal
        project="MaxView"
        workItemId={4201}
        workItemTitle="Timesheet approval flow"
        onClose={jest.fn()}
      />,
    );

    fireEvent.change(screen.getByTestId('qa-lab-create-bug-title'), {
      target: { value: 'Rule failure' },
    });
    fireEvent.change(screen.getByTestId('qa-lab-create-bug-description'), {
      target: { value: 'Repro details' },
    });

    const banner = screen.getByTestId('qa-lab-create-bug-error');
    expect(banner).toHaveAttribute('role', 'alert');
    expect(banner).toHaveTextContent('Azure DevOps error');
    expect(banner).toHaveTextContent(verbatim);

    const submit = screen.getByTestId('qa-lab-create-bug-submit');
    expect(submit).toHaveTextContent('Create');
    expect(submit).not.toHaveTextContent('Create anyway');

    fireEvent.click(submit);
    await waitFor(() => {
      expect(mockMutation.mutateAsync).toHaveBeenCalledWith({
        title: 'Rule failure',
        description: 'Repro details',
        files: [],
      });
    });
  });

  it('VT-12 (PBI-004 AC-1) & VT-14 (PBI-004 AC-3): success view focuses status heading, shows id/link, and Close calls onClose', async () => {
    const onClose = jest.fn();
    render(
      <QaLabCreateBugModal
        project="MaxView"
        workItemId={4201}
        workItemTitle="Timesheet approval flow"
        onClose={onClose}
      />,
    );

    fireEvent.change(screen.getByTestId('qa-lab-create-bug-title'), {
      target: { value: 'Broken checkout' },
    });
    fireEvent.click(screen.getByTestId('qa-lab-create-bug-submit'));

    const success = await screen.findByTestId('qa-lab-create-bug-success');
    expect(success).toHaveTextContent('The Bug is a child of #4201.');

    const statusHeading = screen.getByRole('status');
    expect(statusHeading).toHaveTextContent('Bug created');
    expect(statusHeading).toHaveAttribute('tabIndex', '-1');
    expect(statusHeading).toHaveFocus();

    expect(screen.getByTestId('qa-lab-create-bug-success-id')).toHaveTextContent('Bug #9012');

    const link = screen.getByTestId('qa-lab-create-bug-success-link');
    expect(link).toHaveAttribute('href', 'https://dev.azure.com/org/proj/_workitems/edit/9012');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
    expect(link).toHaveTextContent('Open Bug #9012 in Azure DevOps');

    fireEvent.click(screen.getByTestId('qa-lab-create-bug-done'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('VT-13 (PBI-004 AC-2): omits external links when URLs are not https://', async () => {
    mockMutation = makeMutation({
      error: new QaLabCreateBugError('Network error', 'unknown'),
      mutateAsync: jest.fn().mockResolvedValue({
        id: 9013,
        url: 'javascript:alert(1)',
        title: 'Unsafe link test',
      }),
    });
    jest.mocked(useCreateWorkItemBug).mockReturnValue(
      mockMutation as unknown as ReturnType<typeof useCreateWorkItemBug>,
    );

    render(
      <QaLabCreateBugModal
        project="MaxView"
        workItemId={4201}
        workItemTitle="Timesheet approval flow"
        parentWorkItemUrl="http://insecure.example/4201"
        onClose={jest.fn()}
      />,
    );

    // Non-https parentWorkItemUrl omitted
    expect(screen.getByTestId('qa-lab-create-bug-unknown')).toBeInTheDocument();
    expect(screen.queryByTestId('qa-lab-create-bug-parent-link')).toBeNull();

    // Non-https createdBug.url omitted
    fireEvent.change(screen.getByTestId('qa-lab-create-bug-title'), {
      target: { value: 'Unsafe link test' },
    });
    fireEvent.click(screen.getByTestId('qa-lab-create-bug-submit'));

    await screen.findByTestId('qa-lab-create-bug-success');
    expect(screen.getByTestId('qa-lab-create-bug-success-id')).toHaveTextContent('Bug #9013');
    expect(screen.queryByTestId('qa-lab-create-bug-success-link')).toBeNull();
  });
});
