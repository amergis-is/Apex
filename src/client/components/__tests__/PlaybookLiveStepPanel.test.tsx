import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { PlaybookLiveStepPanel } from '../PlaybookLiveStepPanel';
import type {
  PlaybookStepActivityEntry,
  PlaybookStepChatMessage,
  PlaybookStepChatSettings,
  PlaybookStepRun,
  PlaybookSuspensionDetail,
} from '../../../shared/types/playbook';

const mockGateDecision = { mutate: jest.fn(), isPending: false, isError: false, error: null };
const mockTurn: { mutate: jest.Mock; isPending: boolean; isError: boolean; error: Error | null } = {
  mutate: jest.fn(), isPending: false, isError: false, error: null,
};
const mockDecision = { mutate: jest.fn(), isPending: false, isError: false, error: null };
const mockRefreshStep = jest.fn();
let mockConversation: PlaybookStepChatMessage[] = [];
let mockActivityThreadId: string | null = null;
let mockChat: PlaybookStepChatSettings | undefined;
let mockEntries: PlaybookStepActivityEntry[] = [];
let mockAgentRun: { status: string; label: string } | null = null;

const mockUseAgentChatSession = jest.fn();
jest.mock('../../hooks/useAgentChatSession', () => ({
  useAgentChatSession: (...args: unknown[]) => mockUseAgentChatSession(...args),
}));

const mockUseHarnessModelPicker = jest.fn();
let mockCloudStream: { events: unknown[]; isConnected: boolean; error: string | null } = {
  events: [], isConnected: false, error: null,
};
jest.mock('../../hooks/useHarnessModelPicker', () => ({
  useHarnessModelPicker: (...args: unknown[]) => mockUseHarnessModelPicker(...args),
}));

jest.mock('../../hooks/usePlaybookRuns', () => ({
  useInteractiveAgentDecision: () => mockDecision,
  useInteractiveAgentTurn: () => mockTurn,
  useRefreshPlaybookStep: () => mockRefreshStep,
  usePlaybookGateDecision: () => mockGateDecision,
  usePlaybookStepActivity: () => ({
    data: {
      threadId: mockActivityThreadId,
      entries: mockEntries,
      agentRun: mockAgentRun,
      conversation: mockConversation,
      chat: mockChat,
    },
    isError: false,
  }),
  usePlaybookStepOutput: () => ({ data: null, isPending: false, isError: false }),
}));

jest.mock('../../hooks/useDevWorkbench', () => ({
  usePlaybookCloudAgentActivityStream: () => mockCloudStream,
}));

jest.mock('../MarkdownWithMermaid', () => ({
  MarkdownWithMermaid: ({ content }: { content: string }) => <div>{content}</div>,
}));

function agentStep(overrides: Partial<PlaybookStepRun> = {}): PlaybookStepRun {
  return {
    id: 'row-1',
    runId: 'run-1',
    stepId: 'cursor-agent-1',
    stepType: 'cursor-agent',
    title: 'Create Support Release notes',
    status: 'suspended',
    agentRunId: null,
    resumeToken: 'thread-1',
    outputInline: { threadId: 'thread-1', assigneeUserId: 'user-1', turnCount: 0 },
    outputBlobRef: null,
    expiresAt: null,
    startedAt: '2026-11-24T19:20:00.000Z',
    completedAt: null,
    createdAt: '2026-11-24T19:20:00.000Z',
    updatedAt: '2026-11-24T19:20:00.000Z',
    ...overrides,
  } as PlaybookStepRun;
}

/** A chat draft after `turnCount` turns, with any other draft fields. */
function draft(turnCount: number, fields: Record<string, unknown> = {}): Partial<PlaybookStepRun> {
  return { outputInline: { threadId: 'thread-1', assigneeUserId: 'user-1', turnCount, ...fields } };
}

function chatSettings(overrides: Partial<PlaybookStepChatSettings> = {}): PlaybookStepChatSettings {
  return {
    model: 'model-a',
    modelLocked: false,
    attachmentsSupported: true,
    viewerCanSend: true,
    assigneeName: 'Dana Reyes',
    ...overrides,
  };
}

function sessionState(overrides: Record<string, unknown> = {}) {
  return {
    visibleMessages: [],
    streamingText: '',
    toolProgress: [],
    isRunning: false,
    isSending: false,
    isCancelling: false,
    canWrite: true,
    lastFailure: null,
    lastReceipt: null,
    snapshotLoaded: true,
    snapshotError: null,
    cancel: jest.fn(),
    send: jest.fn(),
    retryFailedRun: jest.fn(),
    steer: jest.fn().mockResolvedValue(true),
    summarize: jest.fn(),
    activity: [],
    connectionState: 'open',
    ...overrides,
  };
}

function renderPanel(step: PlaybookStepRun, suspension: PlaybookSuspensionDetail | null = null) {
  return render(<PlaybookLiveStepPanel project="Apex" runId="run-1" step={step} suspension={suspension} />);
}

const openDetails = () => fireEvent.click(screen.getByTestId('playbook-step-details-toggle'));
const messageBox = () => screen.getByTestId('playbook-interactive-message');
const type = (value: string) => fireEvent.change(messageBox(), { target: { value } });
const headerStatus = () => screen.getByTestId('playbook-step-header-status');

/** The callbacks the panel passed with its last turn. */
function lastTurnCallbacks(): { onSuccess: () => void; onError: () => void } {
  const { calls } = mockTurn.mutate.mock;
  return calls[calls.length - 1][1];
}

async function attach(name = 'scope.md') {
  const file = new File(['# Scope'], name, { type: 'text/markdown' });
  // jsdom has no Blob.text().
  Object.defineProperty(file, 'text', { value: () => Promise.resolve('# Scope') });
  fireEvent.change(screen.getByTestId('playbook-interactive-file-input'), { target: { files: [file] } });
  await screen.findByText(name);
}

describe('PlaybookLiveStepPanel', () => {
  beforeEach(() => {
    mockConversation = [];
    mockActivityThreadId = null;
    mockChat = undefined;
    mockEntries = [];
    mockAgentRun = null;
    Object.assign(mockTurn, { isPending: false, isError: false, error: null });
    mockTurn.mutate.mockReset();
    mockRefreshStep.mockReset();
    mockDecision.mutate.mockReset();
    mockGateDecision.mutate.mockReset();
    mockUseAgentChatSession.mockReset();
    mockUseAgentChatSession.mockReturnValue(sessionState());
    mockUseHarnessModelPicker.mockReset();
    mockUseHarnessModelPicker.mockReturnValue({
      model: 'model-b',
      models: [{ id: 'model-a', displayName: 'Model A' }, { id: 'model-b', displayName: 'Model B' }],
      modelsLoading: false,
      onModelChange: jest.fn(),
    });
  });

  describe('conversation', () => {
    it('shows the chat as messages from each side', () => {
      mockConversation = [
        { id: 'u1', role: 'user', text: 'Draft the notes for 1.12.', at: '2026-11-24T19:21:00.000Z' },
        { id: 'a1', role: 'agent', text: 'Here is the draft.', at: '2026-11-24T19:22:00.000Z' },
      ];
      renderPanel(agentStep(draft(1)));
      const thread = screen.getByTestId('playbook-interactive-conversation');
      const ids = Array.from(thread.querySelectorAll('[data-message-id]'))
        .map((item) => item.getAttribute('data-message-id'));
      expect(ids).toEqual(['u1', 'a1']);
      expect(thread).toHaveTextContent('Draft the notes for 1.12.');
      expect(thread).toHaveTextContent('Here is the draft.');
    });

    it('prefers the live session messages, without the lines meant for Apex', () => {
      mockConversation = [{ id: 'a1', role: 'agent', text: 'Here is the draft.', at: '2026-11-24T19:22:00.000Z' }];
      mockUseAgentChatSession.mockReturnValue(sessionState({
        visibleMessages: [
          { id: 'a1', role: 'agent', text: 'Here is the draft.\nREADY FOR APPROVAL', ts: '2026-11-24T19:22:00.000Z' },
          { id: 't1', role: 'agent', toolName: '_reasoning', text: 'Private notes', ts: '2026-11-24T19:22:01.000Z' },
        ],
      }));
      renderPanel(agentStep(draft(1)));
      const thread = screen.getByTestId('playbook-interactive-conversation');
      expect(thread).toHaveTextContent('Here is the draft.');
      expect(thread).not.toHaveTextContent('READY FOR APPROVAL');
      expect(thread).not.toHaveTextContent('Private notes');
    });

    describe('when the live session has only the replies of the agent', () => {
      const replies = [
        { id: 'a1', role: 'agent', text: 'What do you want to build?', ts: '2026-11-24T19:20:00.000Z' },
        { id: 'a2', role: 'agent', text: 'One theme or two?', ts: '2026-11-24T19:22:00.000Z' },
        { id: 'a3', role: 'agent', text: 'What is its name?', ts: '2026-11-24T19:24:00.000Z' },
      ];
      const shownIds = () => Array.from(
        screen.getByTestId('playbook-interactive-conversation').querySelectorAll('[data-message-id]'),
      ).map((item) => item.getAttribute('data-message-id'));

      it('keeps every message of the person, in the order of the chat', () => {
        mockConversation = [
          { id: 'u0', role: 'user', text: 'Ask what to build.', at: '2026-11-24T19:19:00.000Z' },
          { id: 'a1', role: 'agent', text: 'What do you want to build?', at: '2026-11-24T19:20:00.000Z' },
          { id: 'u1', role: 'user', text: 'A new theme', at: '2026-11-24T19:21:00.000Z' },
          { id: 'a2', role: 'agent', text: 'One theme or two?', at: '2026-11-24T19:22:00.000Z' },
          { id: 'u2', role: 'user', text: 'One is fine', at: '2026-11-24T19:23:00.000Z' },
        ];
        mockUseAgentChatSession.mockReturnValue(sessionState({ visibleMessages: replies }));
        renderPanel(agentStep({ ...draft(3), inputInline: { prompt: 'Ask what to build.' } }));
        expect(shownIds()).toEqual(['a1', 'u1', 'a2', 'u2', 'a3']);
      });

      it('shows a message once when the session holds its own copy', () => {
        mockConversation = [{ id: 'u1', role: 'user', text: 'A new theme', at: '2026-11-24T19:21:00.000Z' }];
        mockUseAgentChatSession.mockReturnValue(sessionState({
          visibleMessages: [
            replies[0],
            { id: 'command-1', role: 'user', text: 'A new theme', ts: '2026-11-24T19:21:00.000Z' },
          ],
        }));
        renderPanel(agentStep(draft(2)));
        expect(shownIds()).toEqual(['a1', 'command-1']);
      });

      it('keeps a new message above the reply that answers it', () => {
        mockUseAgentChatSession.mockReturnValue(sessionState({ visibleMessages: replies.slice(0, 1) }));
        const step = agentStep(draft(1));
        const { rerender } = renderPanel(step);
        type('A new theme');
        fireEvent.click(screen.getByTestId('playbook-interactive-send'));
        expect(shownIds()).toEqual(['a1', 'pending-turn']);

        mockUseAgentChatSession.mockReturnValue(sessionState({ visibleMessages: replies.slice(0, 2) }));
        rerender(<PlaybookLiveStepPanel project="Apex" runId="run-1" step={step} />);
        expect(shownIds()).toEqual(['a1', 'pending-turn', 'a2']);

        mockConversation = [{ id: 'u1', role: 'user', text: 'A new theme', at: '2026-11-24T19:21:00.000Z' }];
        rerender(<PlaybookLiveStepPanel project="Apex" runId="run-1" step={step} />);
        expect(shownIds()).toEqual(['a1', 'u1', 'a2']);
      });

      it('shows no working row under a finished reply, and reads the step again when the turn ends', () => {
        mockUseAgentChatSession.mockReturnValue(sessionState({ visibleMessages: replies, isRunning: true }));
        const step = agentStep({ ...draft(3), agentRunId: 'agent-run-1' });
        const { rerender } = renderPanel(step);
        expect(screen.queryByTestId('playbook-interactive-streaming')).not.toBeInTheDocument();
        expect(mockRefreshStep).not.toHaveBeenCalled();

        mockUseAgentChatSession.mockReturnValue(sessionState({ visibleMessages: replies, terminalRevision: 1 }));
        rerender(<PlaybookLiveStepPanel project="Apex" runId="run-1" step={step} />);
        expect(mockRefreshStep).toHaveBeenCalledTimes(1);
      });
    });

    it('shows an empty chat, then a working reply while a turn runs', () => {
      const { unmount } = renderPanel(agentStep());
      expect(screen.getByTestId('playbook-interactive-conversation')).toHaveTextContent('No messages yet');
      unmount();

      mockConversation = [{ id: 'u1', role: 'user', text: 'Go', at: '2026-11-24T19:21:00.000Z' }];
      renderPanel(agentStep({ agentRunId: 'agent-run-1' }));
      expect(screen.getAllByTestId('playbook-interactive-streaming')).toHaveLength(1);
      expect(screen.getByTestId('playbook-interactive-stop')).toBeInTheDocument();
      expect(screen.getByTestId('playbook-interactive-steer')).toBeDisabled();
    });

    it('sends a picked choice as the next turn', () => {
      mockConversation = [{
        id: 'a1', role: 'agent', text: 'Pick one:\n\na. First option\nb. Second option', at: '2026-11-24T19:22:00.000Z',
      }];
      renderPanel(agentStep(draft(1)));
      fireEvent.click(screen.getByText('First option'));
      fireEvent.click(screen.getByRole('button', { name: /Submit answers/i }));
      expect(mockTurn.mutate).toHaveBeenCalledWith(
        { message: expect.stringContaining('A') },
        expect.anything(),
      );
    });

    it('shows one failure with a retry that sends the last message through the Playbook', () => {
      mockConversation = [{ id: 'u1', role: 'user', text: 'Draft it.', at: '2026-11-24T19:21:00.000Z' }];
      renderPanel(agentStep(draft(1, { lastTurnError: 'The agent stopped.' })));
      expect(screen.getAllByText(/The agent stopped/)).toHaveLength(1);
      fireEvent.click(screen.getByTestId('playbook-interactive-retry'));
      expect(mockTurn.mutate).toHaveBeenCalledWith({ message: 'Draft it.' }, expect.anything());
    });

    it('does not bring back an old failure after a good reply', () => {
      mockUseAgentChatSession.mockReturnValue(sessionState({
        lastFailure: { runId: 'r1', reason: 'Model quota reached.', failedAt: '2026-11-24T19:21:00.000Z' },
      }));
      const { unmount } = renderPanel(agentStep(draft(2)));
      expect(screen.queryByText(/Model quota reached/)).not.toBeInTheDocument();
      expect(screen.queryByTestId('playbook-interactive-retry')).not.toBeInTheDocument();
      unmount();

      renderPanel(agentStep(draft(2, { lastTurnError: 'Agent run r1 ended as failed.' })));
      expect(screen.getAllByText(/Model quota reached/)).toHaveLength(1);
    });
  });

  describe('reply status and proposal json', () => {
    const issues = { inputInline: { proposalKind: 'github-issues@1' } };
    const reply = { id: 'a1', role: 'agent', text: 'Which format?', ts: '2026-11-24T19:22:00.000Z' };

    it('stops saying the agent works once the reply is complete, but holds the next message', () => {
      mockUseAgentChatSession.mockReturnValue(sessionState({ visibleMessages: [reply], isRunning: true }));
      renderPanel(agentStep({ ...draft(1), agentRunId: 'agent-run-1' }));
      expect(headerStatus()).toHaveTextContent('Waiting for your reply');
      expect(screen.queryByTestId('playbook-interactive-stop')).not.toBeInTheDocument();
      expect(screen.getByTestId('playbook-interactive-saving')).toBeInTheDocument();
      type('CSV');
      fireEvent.keyDown(messageBox(), { key: 'Enter' });
      expect(mockTurn.mutate).not.toHaveBeenCalled();
      expect(messageBox()).toHaveValue('CSV');
    });

    it('shows the saved reply when the live session missed it', () => {
      mockConversation = [
        { id: 'u1', role: 'user', text: 'Plan it.', at: '2026-11-24T19:21:00.000Z' },
        { id: 'a1', role: 'agent', text: 'The plan is ready.', at: '2026-11-24T19:22:00.000Z' },
      ];
      mockUseAgentChatSession.mockReturnValue(sessionState({
        visibleMessages: [{ id: 'u1', role: 'user', text: 'Plan it.', ts: '2026-11-24T19:21:00.000Z' }],
        isRunning: true,
      }));
      renderPanel(agentStep(draft(1)));
      expect(screen.getByText('The plan is ready.')).toBeInTheDocument();
      expect(headerStatus()).toHaveTextContent('Waiting for your reply');
      type('Go on');
      fireEvent.keyDown(messageBox(), { key: 'Enter' });
      expect(mockTurn.mutate).toHaveBeenCalled();
    });

    it('says what the agent writes instead of streaming the json', () => {
      mockUseAgentChatSession.mockReturnValue(sessionState({
        isRunning: true,
        streamingText: 'Here is the brief.\n\n```json\n{"title":"Export',
      }));
      renderPanel(agentStep({ ...draft(1), ...issues, agentRunId: 'agent-run-1' }));
      const thread = screen.getByTestId('playbook-interactive-conversation');
      expect(thread).toHaveTextContent('Here is the brief.');
      expect(thread).not.toHaveTextContent('"title"');
      expect(screen.getByTestId('playbook-interactive-streaming-status')).toHaveTextContent('Writing the proposal');
    });

    it('leaves the json out of a finished reply', () => {
      mockUseAgentChatSession.mockReturnValue(sessionState({
        visibleMessages: [{ ...reply, text: 'The brief.\n\n```json\n{"title":"Export"}\n```\nREADY FOR APPROVAL' }],
      }));
      renderPanel(agentStep({ ...draft(1), ...issues }));
      const thread = screen.getByTestId('playbook-interactive-conversation');
      expect(thread).toHaveTextContent('The brief.');
      expect(thread).not.toHaveTextContent('"title"');
    });

    it('shows what changed after a revision', () => {
      renderPanel(agentStep(draft(3, {
        proposalText: '{}', proposalOk: true, previousReportMd: 'Export CSV', proposalReportMd: 'Export CSV and PDF',
      })));
      fireEvent.click(screen.getByTestId('playbook-interactive-proposal-changes'));
      const diff = screen.getByTestId('playbook-interactive-proposal-diff');
      expect(diff).toHaveTextContent('- Export CSV');
      expect(diff).toHaveTextContent('+ Export CSV and PDF');
    });
  });

  describe('composer', () => {
    it('sends with Enter and with Ctrl+Enter, and leaves Shift+Enter for a new line', () => {
      renderPanel(agentStep());
      type('Draft the notes.');
      fireEvent.keyDown(messageBox(), { key: 'Enter', shiftKey: true });
      expect(mockTurn.mutate).not.toHaveBeenCalled();
      fireEvent.keyDown(messageBox(), { key: 'Enter' });
      expect(mockTurn.mutate).toHaveBeenLastCalledWith({ message: 'Draft the notes.' }, expect.anything());

      type('And the summary.');
      fireEvent.keyDown(messageBox(), { key: 'Enter', ctrlKey: true });
      expect(mockTurn.mutate).toHaveBeenLastCalledWith({ message: 'And the summary.' }, expect.anything());
      expect(mockTurn.mutate).toHaveBeenCalledTimes(2);
    });

    it('sends the attached files and the chosen model, then clears the files on success', async () => {
      mockChat = chatSettings();
      renderPanel(agentStep());
      expect(mockUseHarnessModelPicker).toHaveBeenCalledWith('model-a');
      await attach();
      type('Use this scope.');
      fireEvent.click(screen.getByTestId('playbook-interactive-send'));
      expect(mockTurn.mutate).toHaveBeenCalledWith(
        {
          message: 'Use this scope.',
          attachments: [expect.objectContaining({ name: 'scope.md', content: '# Scope' })],
          model: 'model-b',
        },
        expect.anything(),
      );
      act(() => lastTurnCallbacks().onSuccess());
      expect(screen.queryByTestId('playbook-interactive-attachments')).not.toBeInTheDocument();
    });

    it('sends files with no text, and takes pasted files', async () => {
      mockChat = chatSettings();
      renderPanel(agentStep());
      const file = new File(['x'], 'shot.png', { type: 'image/png' });
      const paste = createEvent.paste(messageBox(), {
        clipboardData: { items: [{ kind: 'file', getAsFile: () => file }], files: [file] },
      });
      fireEvent(messageBox(), paste);
      await screen.findByTestId('playbook-interactive-attachments');
      fireEvent.click(screen.getByTestId('playbook-interactive-send'));
      expect(mockTurn.mutate).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Please use the attached files as additional context.',
          attachments: [expect.objectContaining({ type: 'image/png' })],
        }),
        expect.anything(),
      );
    });

    it('offers no attachments and sends no model when the server does not support them', () => {
      mockChat = chatSettings({ attachmentsSupported: false });
      const { unmount } = renderPanel(agentStep());
      expect(screen.queryByRole('button', { name: 'Attach files' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('playbook-interactive-file-input')).not.toBeInTheDocument();
      unmount();

      mockChat = undefined;
      renderPanel(agentStep());
      expect(screen.queryByRole('button', { name: 'Attach files' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('playbook-interactive-model')).not.toBeInTheDocument();
      expect(messageBox()).toBeEnabled();
    });

    it('shows a model the author set, locked, and leaves it out of the turn', () => {
      mockChat = chatSettings({ modelLocked: true });
      renderPanel(agentStep());
      expect(screen.getByTestId('playbook-interactive-model-trigger')).toBeDisabled();
      expect(screen.getByTestId('playbook-interactive-model-trigger')).toHaveTextContent('Model A');
      expect(screen.getByTestId('playbook-interactive-model-locked')).toHaveTextContent('Set by the Playbook author');
      type('Go');
      fireEvent.click(screen.getByTestId('playbook-interactive-send'));
      expect(mockTurn.mutate).toHaveBeenCalledWith({ message: 'Go' }, expect.anything());
    });

    it('puts the text back and keeps the files when a send fails', async () => {
      mockChat = chatSettings();
      const step = agentStep();
      const { rerender } = renderPanel(step);
      await attach();
      type('Use this scope.');
      fireEvent.click(screen.getByTestId('playbook-interactive-send'));
      expect(messageBox()).toHaveValue('');
      const thread = screen.getByTestId('playbook-interactive-conversation');
      expect(thread).toHaveTextContent('Use this scope.');

      act(() => lastTurnCallbacks().onError());
      Object.assign(mockTurn, { isError: true, error: new Error('The run is busy.') });
      rerender(<PlaybookLiveStepPanel project="Apex" runId="run-1" step={step} />);

      expect(messageBox()).toHaveValue('Use this scope.');
      expect(screen.getByTestId('playbook-interactive-attachments')).toHaveTextContent('scope.md');
      expect(thread).not.toHaveTextContent('Use this scope.');
      expect(screen.getByRole('alert')).toHaveTextContent('The run is busy.');
    });

    it('keeps unsent text for each step when another step opens', () => {
      const unsentText = new Map<string, string>();
      const panel = (id: string) => (
        <PlaybookLiveStepPanel key={id} project="Apex" runId="run-1" step={agentStep({ id })} unsentText={unsentText} />
      );
      const { rerender } = render(panel('row-1'));
      type('Half a thought');

      rerender(panel('row-2'));
      expect(messageBox()).toHaveValue('');

      rerender(panel('row-1'));
      expect(messageBox()).toHaveValue('Half a thought');
    });

    it('takes a follow-up while the agent works', async () => {
      const session = sessionState({ isRunning: true });
      mockUseAgentChatSession.mockReturnValue(session);
      renderPanel(agentStep({ agentRunId: 'agent-run-1' }));
      expect(messageBox()).toHaveAttribute('placeholder', 'Send a follow-up while the agent works…');
      type('Also add a summary.');
      fireEvent.keyDown(messageBox(), { key: 'Enter' });
      await waitFor(() => expect(session.steer).toHaveBeenCalledWith('Also add a summary.'));
      expect(mockTurn.mutate).not.toHaveBeenCalled();
    });

    it('keeps a follow-up in the box when no live run can take it', async () => {
      renderPanel(agentStep({ agentRunId: 'agent-run-1' }));
      type('Also add a summary.');
      fireEvent.click(screen.getByTestId('playbook-interactive-steer'));
      expect(await screen.findByText(/cannot take a follow-up right now/)).toBeInTheDocument();
      expect(messageBox()).toHaveValue('Also add a summary.');
    });

    it('is read-only for a viewer who is not the assignee, and names who it waits for', () => {
      mockChat = chatSettings({ viewerCanSend: false });
      renderPanel(agentStep(draft(1, { proposalText: 'Ship it.', proposalOk: true })));
      expect(messageBox()).toBeDisabled();
      expect(screen.getByTestId('playbook-interactive-readonly-notice')).toHaveTextContent('waiting for Dana Reyes');
      expect(headerStatus()).toHaveTextContent('Waiting for Dana Reyes');
      expect(screen.getByText('Ship it.')).toBeInTheDocument();
      expect(screen.queryByTestId('playbook-interactive-approve')).not.toBeInTheDocument();
      expect(screen.queryByTestId('playbook-interactive-reject')).not.toBeInTheDocument();
      expect(mockUseAgentChatSession).toHaveBeenCalledWith('thread-1', { harnessArea: 'playbook-step', locked: true });
    });
  });

  describe('proposal', () => {
    it('lets the initiator answer a gate handoff without showing a second approval', () => {
      renderPanel(agentStep(draft(1, { handoffToGate: 'approve' })));
      expect(screen.getByTestId('playbook-interactive-asking')).toHaveTextContent('Reply to the agent');
      expect(screen.queryByTestId('playbook-interactive-approve')).not.toBeInTheDocument();
      expect(screen.queryByTestId('playbook-interactive-reject')).not.toBeInTheDocument();
      type('Include CSV.');
      fireEvent.click(screen.getByTestId('playbook-interactive-send'));
      expect(mockTurn.mutate).toHaveBeenCalledWith({ message: 'Include CSV.' }, expect.anything());
    });

    it('shows a handoff proposal as a draft with no approve button', () => {
      renderPanel(agentStep(draft(1, { handoffToGate: 'approve', proposalText: 'Draft scope.', proposalOk: true })));
      expect(screen.getByText('Draft proposal')).toBeInTheDocument();
      expect(screen.queryByTestId('playbook-interactive-approve')).not.toBeInTheDocument();
      expect(headerStatus()).toHaveTextContent('Waiting for your reply');
    });

    it('hides the automatic kickoff and lets the requester revise the rendered spec', () => {
      mockConversation = [
        { id: 'seed', role: 'user', text: 'Internal routing prompt.', at: '2026-11-24T19:21:00.000Z' },
        { id: 'a1', role: 'agent', text: 'The spec is ready.', at: '2026-11-24T19:22:00.000Z' },
      ];
      renderPanel(agentStep({
        inputInline: { prompt: 'Internal routing prompt.', proposalKind: 'delivery-documents@1' },
        ...draft(1, {
          proposalOk: true,
          proposalText: '{"files":[]}',
          proposalReportMd: '# Approved scope\n\nExport selected releases.',
        }),
      }));
      expect(screen.queryByText('Internal routing prompt.')).not.toBeInTheDocument();
      expect(screen.getByText(/Export selected releases/)).toBeInTheDocument();
      expect(screen.getByTestId('playbook-interactive-approve')).toBeEnabled();
      type('Include the current sort order.');
      fireEvent.click(screen.getByRole('button', { name: 'Request changes' }));
      expect(mockDecision.mutate).toHaveBeenCalledWith({
        decision: 'rejected', feedback: 'Include the current sort order.',
      }, expect.anything());
    });

    it('shows a proposal problem only for a proposal an agent wrote', () => {
      const { unmount } = renderPanel(agentStep(draft(0, { proposalReason: 'The proposal is empty.' })));
      expect(screen.queryByText('The proposal is empty.')).not.toBeInTheDocument();
      unmount();

      renderPanel(agentStep(draft(1, {
        proposalText: 'Ship it.',
        proposalOk: false,
        proposalReason: 'The outcome must be one of: approved, rework.',
      })));
      expect(screen.getByText('The outcome must be one of: approved, rework.')).toBeInTheDocument();
      expect(screen.getByTestId('playbook-interactive-approve')).toBeDisabled();
    });

    it('says the agent is asking when a turn ended without a proposal, and offers no decision', () => {
      renderPanel(agentStep(draft(1, { proposalText: null, proposalOk: false })));
      expect(screen.getByTestId('playbook-interactive-asking')).toHaveTextContent('Agent is asking');
      expect(screen.queryByText('Proposal to approve')).not.toBeInTheDocument();
      expect(screen.queryByTestId('playbook-interactive-approve')).not.toBeInTheDocument();
      expect(screen.queryByTestId('playbook-interactive-reject')).not.toBeInTheDocument();
      expect(messageBox()).toBeInTheDocument();
    });

    it('shows a proposal to approve, not the asking note, once the agent marks a result ready', () => {
      renderPanel(agentStep(draft(2, { proposalText: 'The final notes.', proposalOk: true })));
      expect(screen.queryByTestId('playbook-interactive-asking')).not.toBeInTheDocument();
      expect(screen.getByText('Proposal to approve')).toBeInTheDocument();
      expect(screen.getByTestId('playbook-interactive-approve')).toBeEnabled();
    });

    it('rejects a proposal only with feedback typed, and sends that feedback to the agent', () => {
      renderPanel(agentStep(draft(2, { proposalText: 'Draft.', proposalOk: true })));
      const reject = screen.getByTestId('playbook-interactive-reject');
      expect(reject).toBeDisabled();

      type('Use the 1.13 release.');
      expect(reject).toBeEnabled();
      fireEvent.click(reject);

      expect(mockDecision.mutate).toHaveBeenCalledWith(
        { decision: 'rejected', feedback: 'Use the 1.13 release.' },
        expect.anything(),
      );
      expect(messageBox()).toHaveValue('Use the 1.13 release.');
      act(() => mockDecision.mutate.mock.calls[0][1].onSuccess());
      expect(messageBox()).toHaveValue('');
    });

    it('opens the proposal in a full view with the same decision and the same feedback text', () => {
      renderPanel(agentStep(draft(2, { proposalText: 'Draft.', proposalOk: true })));
      type('Use the 1.13');
      fireEvent.click(screen.getByTestId('playbook-interactive-proposal-expand'));
      const full = screen.getByRole('dialog', { name: 'Proposal to approve' });
      expect(full).toHaveTextContent('Draft.');

      const feedback = screen.getByTestId('playbook-interactive-proposal-full-feedback');
      expect(feedback).toHaveValue('Use the 1.13');
      fireEvent.change(feedback, { target: { value: 'Use the 1.13 release.' } });
      expect(messageBox()).toHaveValue('Use the 1.13 release.');

      fireEvent.click(screen.getByTestId('playbook-interactive-proposal-full-approve'));
      expect(mockDecision.mutate).toHaveBeenCalledWith({ decision: 'approved' });
      fireEvent.click(screen.getByTestId('playbook-interactive-proposal-full-reject'));
      expect(mockDecision.mutate).toHaveBeenLastCalledWith(
        { decision: 'rejected', feedback: 'Use the 1.13 release.' }, expect.anything(),
      );
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('closes the full view with Escape, and offers no decision to a viewer', () => {
      mockChat = chatSettings({ viewerCanSend: false });
      renderPanel(agentStep(draft(1, { proposalText: 'Ship it.', proposalOk: true })));
      fireEvent.click(screen.getByTestId('playbook-interactive-proposal-expand'));
      expect(screen.getByRole('dialog')).toHaveTextContent('Ship it.');
      expect(screen.queryByTestId('playbook-interactive-proposal-full-approve')).not.toBeInTheDocument();
      expect(screen.queryByTestId('playbook-interactive-proposal-full-feedback')).not.toBeInTheDocument();
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('sends the files and the model with the feedback, then clears the files', async () => {
      mockChat = chatSettings();
      renderPanel(agentStep(draft(2, { proposalText: 'Draft.', proposalOk: true })));
      await attach();
      type('Use this scope.');
      fireEvent.click(screen.getByTestId('playbook-interactive-reject'));
      expect(mockDecision.mutate).toHaveBeenCalledWith({
        decision: 'rejected',
        feedback: 'Use this scope.',
        attachments: [expect.objectContaining({ name: 'scope.md' })],
        model: 'model-b',
      }, expect.anything());
      act(() => mockDecision.mutate.mock.calls[0][1].onSuccess());
      expect(screen.queryByTestId('playbook-interactive-attachments')).not.toBeInTheDocument();
    });

    it('sends nothing more while a decision is on its way', () => {
      mockDecision.isPending = true;
      try {
        renderPanel(agentStep(draft(2, { proposalText: 'Draft.', proposalOk: true })));
        type('Use the 1.13 release.');
        fireEvent.keyDown(messageBox(), { key: 'Enter' });
        expect(mockTurn.mutate).not.toHaveBeenCalled();
        expect(messageBox()).toHaveValue('Use the 1.13 release.');
      } finally {
        mockDecision.isPending = false;
      }
    });

    it('approves the proposal through the decision hook', () => {
      renderPanel(agentStep(draft(1, { proposalText: 'Draft.', proposalOk: true })));
      fireEvent.click(screen.getByTestId('playbook-interactive-approve'));
      expect(mockDecision.mutate).toHaveBeenCalledWith({ decision: 'approved' });
    });

    it('blocks a decision while the agent works', () => {
      renderPanel(agentStep({ agentRunId: 'agent-run-1', ...draft(2, { proposalText: 'Draft.', proposalOk: true }) }));
      type('Change it.');
      expect(screen.getByTestId('playbook-interactive-approve')).toBeDisabled();
      expect(screen.getByTestId('playbook-interactive-reject')).toBeDisabled();
    });

    it('keeps the message box open after a rejection, so the chat carries on', () => {
      renderPanel(agentStep(draft(2, { rejectedRevisions: 1, proposalText: null, proposalOk: false })));
      expect(messageBox()).toBeInTheDocument();
      expect(screen.getByTestId('playbook-interactive-send')).toBeInTheDocument();
      expect(screen.queryByText(/New messages are closed/)).not.toBeInTheDocument();
    });

    it('does not say the agent is asking before its first turn, or while it works', () => {
      const { unmount } = renderPanel(agentStep());
      expect(screen.queryByTestId('playbook-interactive-asking')).not.toBeInTheDocument();
      unmount();
      renderPanel(agentStep({ agentRunId: 'agent-run-1', ...draft(1) }));
      expect(screen.queryByTestId('playbook-interactive-asking')).not.toBeInTheDocument();
    });
  });

  describe('header status', () => {
    it('does not show the last agent run label as the state of a waiting chat', () => {
      mockAgentRun = { status: 'completed', label: 'completed' };
      renderPanel(agentStep(draft(1)));
      expect(headerStatus()).toHaveTextContent('Waiting for your reply');
      expect(headerStatus()).not.toHaveTextContent(/completed/i);
    });

    it.each([
      ['the agent works', agentStep({ agentRunId: 'agent-run-1', ...draft(1) }), 'Agent is working'],
      ['the first turn has not started', agentStep(), 'Starting the agent'],
      ['a proposal is ready', agentStep(draft(1, { proposalText: 'Notes.', proposalOk: true })), 'Waiting for your approval'],
      ['a proposal fails its checks', agentStep(draft(1, { proposalText: 'Notes.', proposalOk: false })), 'Waiting for your reply'],
      ['the step is done', agentStep({ status: 'completed' }), 'Completed'],
    ])('says what is happening when %s', (_case, step, label) => {
      renderPanel(step);
      expect(headerStatus()).toHaveTextContent(label);
    });

    it('has no control that expands, shrinks or closes the panel', () => {
      renderPanel(agentStep());
      expect(screen.queryByTestId('playbook-live-step-panel-toggle')).not.toBeInTheDocument();
      expect(screen.queryByTestId('playbook-live-step-panel-maximize')).not.toBeInTheDocument();
      expect(screen.queryByTestId('playbook-live-step-panel-close')).not.toBeInTheDocument();
    });
  });

  describe('Details', () => {
    it('starts closed, opens on the log, and moves focus in', () => {
      renderPanel(agentStep());
      const toggle = screen.getByTestId('playbook-step-details-toggle');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByTestId('playbook-step-details')).not.toBeInTheDocument();

      openDetails();
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(toggle).toHaveAttribute('aria-controls', screen.getByTestId('playbook-step-details').id);
      expect(screen.getByTestId('playbook-live-step-panel-tab-log')).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('playbook-step-details-close')).toHaveFocus();
      expect(screen.getByTestId('playbook-interactive-chat')).toBeInTheDocument();
    });

    it('closes with Escape or the close button, and gives focus back', () => {
      renderPanel(agentStep());
      const toggle = screen.getByTestId('playbook-step-details-toggle');
      openDetails();
      fireEvent.keyDown(screen.getByTestId('playbook-step-details-close'), { key: 'Escape' });
      expect(screen.queryByTestId('playbook-step-details')).not.toBeInTheDocument();
      expect(toggle).toHaveFocus();

      openDetails();
      fireEvent.click(screen.getByTestId('playbook-step-details-close'));
      expect(screen.queryByTestId('playbook-step-details')).not.toBeInTheDocument();
      expect(toggle).toHaveFocus();
    });

    it('stays open when Escape closes the model menu, or when the map covers it', () => {
      mockChat = chatSettings();
      const { container } = renderPanel(agentStep());
      openDetails();
      const trigger = screen.getByTestId('playbook-interactive-model-trigger');
      fireEvent.click(trigger);
      expect(trigger).toHaveAttribute('aria-expanded', 'true');
      fireEvent.keyDown(trigger, { key: 'Escape' });
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByTestId('playbook-step-details')).toBeInTheDocument();

      container.setAttribute('inert', '');
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(screen.getByTestId('playbook-step-details')).toBeInTheDocument();
    });

    it('switches tabs by click and by arrow key', () => {
      renderPanel(agentStep());
      openDetails();
      const log = screen.getByTestId('playbook-live-step-panel-tab-log');
      const inputs = screen.getByTestId('playbook-live-step-panel-tab-inputs');
      const details = screen.getByTestId('playbook-live-step-panel-tab-details');
      fireEvent.click(details);
      expect(details).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByText('Resolved input')).toBeInTheDocument();

      fireEvent.keyDown(details, { key: 'ArrowRight' });
      expect(log).toHaveFocus();
      expect(log).toHaveAttribute('aria-selected', 'true');
      fireEvent.keyDown(log, { key: 'ArrowRight' });
      expect(inputs).toHaveAttribute('aria-selected', 'true');
    });

    it('is open to a viewer who cannot reply', () => {
      mockChat = chatSettings({ viewerCanSend: false });
      renderPanel(agentStep());
      openDetails();
      expect(screen.getByTestId('playbook-step-details')).toBeInTheDocument();
    });

    it('says the agent is starting instead of showing a queued agent', () => {
      renderPanel(agentStep());
      openDetails();
      expect(screen.getByTestId('playbook-step-awaiting-message')).toHaveTextContent('Starting the agent');
      expect(screen.queryByLabelText('Progress')).not.toBeInTheDocument();
      expect(screen.queryByText('Waiting for the first output…')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Still running')).not.toBeInTheDocument();
    });

    it('asks for a message when the agent could not start from the step prompt', () => {
      renderPanel(agentStep(draft(0, {
        lastTurnError: 'The agent could not start from the step\'s prompt: Admission is full.',
      })));
      openDetails();
      expect(screen.getByTestId('playbook-step-awaiting-message')).toHaveTextContent('did not start');
      expect(screen.getByRole('alert')).toHaveTextContent('Admission is full');
    });

    it('says the turn finished once the agent has replied', () => {
      renderPanel(agentStep(draft(1)));
      openDetails();
      expect(screen.getByTestId('playbook-step-awaiting-message')).toHaveTextContent('finished its turn');
    });

    it('shows the progress tracker while a turn is running', () => {
      renderPanel(agentStep({ agentRunId: 'agent-run-1' }));
      openDetails();
      expect(screen.queryByTestId('playbook-step-awaiting-message')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Progress')).toBeInTheDocument();
    });

    it('logs what the agent of an interactive step did', () => {
      mockEntries = [{ id: 'e1', kind: 'tool', title: 'read_file', at: '2026-11-24T19:21:00.000Z' }];
      renderPanel(agentStep({ stepType: 'interactive-agent', ...draft(1) }));
      openDetails();
      expect(within(screen.getByTestId('playbook-step-log')).getByText('Reading files')).toBeInTheDocument();
    });
  });

  describe('approval step', () => {
    const gate = agentStep({
      stepId: 'approve', stepType: 'approval-gate', title: 'Approve the scope', outputInline: null,
      inputInline: { subject: 'Release 1.12 scope' },
    });
    const suspension = {
      stepId: 'approve', reason: 'approval_gate', deadline: null,
    } as unknown as PlaybookSuspensionDetail;

    it('puts the report first and sends the note with the decision', () => {
      render(
        <PlaybookLiveStepPanel
          project="Apex" runId="run-1" step={gate} suspension={suspension} report="Ship these items."
        />,
      );
      expect(headerStatus()).toHaveTextContent('Waiting for a decision');
      const report = screen.getByTestId('playbook-live-step-report');
      const note = screen.getByTestId('playbook-live-step-note');
      expect(report).toHaveTextContent('Ship these items.');
      expect(report.compareDocumentPosition(note)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(note).toHaveAttribute('maxlength', '4000');
      expect(screen.queryByTestId('playbook-step-details')).not.toBeInTheDocument();

      fireEvent.change(note, { target: { value: '  Go with Option B. ' } });
      fireEvent.click(screen.getByTestId('playbook-live-step-approve'));
      expect(mockGateDecision.mutate).toHaveBeenCalledWith({ decision: 'approved', comment: 'Go with Option B.' });
    });

    it('rejects without a note, and says when there is no report', () => {
      renderPanel(gate, suspension);
      expect(screen.getByText(/did not save a report/)).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('playbook-live-step-reject'));
      expect(mockGateDecision.mutate).toHaveBeenCalledWith({ decision: 'rejected' });
    });
  });

  describe('steps without a chat or a decision', () => {
    it('mounts the shared Chat Harness for interactive-agent steps using the step threadId', () => {
      renderPanel(agentStep({ stepType: 'interactive-agent' }));
      expect(screen.getByTestId('playbook-interactive-harness')).toHaveAttribute('data-harness-area', 'playbook-step');
      expect(mockUseAgentChatSession).toHaveBeenCalledWith('thread-1', { harnessArea: 'playbook-step', locked: false });
    });

    it('mounts the read-only Chat Harness for autonomous cursor-agent steps when activity returns threadId', () => {
      mockActivityThreadId = 'cursor-thread-42';
      renderPanel(agentStep({ status: 'running', outputInline: null, agentRunId: 'agent-run-42' }));
      expect(screen.getByTestId('playbook-cursor-agent-harness')).toHaveAttribute('data-harness-area', 'playbook-step');
      expect(screen.queryByTestId('playbook-cursor-agent-composer')).not.toBeInTheDocument();
      expect(screen.queryByTestId('playbook-step-log')).not.toBeInTheDocument();
      expect(mockUseAgentChatSession).toHaveBeenCalledWith('cursor-thread-42', {
        harnessArea: 'playbook-step',
        locked: true,
      });
    });

    it('shows the saved reply of a finished autonomous agent, not its prompt', () => {
      mockActivityThreadId = 'cursor-thread-42';
      mockUseAgentChatSession.mockReturnValue(sessionState({
        visibleMessages: [{ id: 'p1', role: 'user', text: 'Long step prompt.', ts: '2026-11-24T19:20:00.000Z' }],
      }));
      renderPanel(agentStep({ status: 'completed', outputInline: { reportMd: 'The finding.' } }));
      const harness = screen.getByTestId('playbook-cursor-agent-harness');
      expect(harness).toHaveTextContent('The finding.');
      expect(harness).not.toHaveTextContent('Long step prompt.');
    });

    it('shows the live reply once while the log also holds a copy of it', () => {
      mockActivityThreadId = 'cursor-thread-42';
      mockEntries = [
        { id: 'm1', kind: 'message', title: 'Agent', detail: 'Review: the change is', at: '2026-11-24T19:21:00.000Z' },
      ];
      mockUseAgentChatSession.mockReturnValue(sessionState({
        isRunning: true, streamingText: 'Review: the change is complete.',
      }));
      renderPanel(agentStep({ status: 'suspended', outputInline: null, agentRunId: 'agent-run-42' }));
      expect(screen.getAllByText(/Review: the change is/)).toHaveLength(1);
    });

    it('keeps the chat and the result of a finished chat together', () => {
      mockActivityThreadId = 'thread-1';
      mockConversation = [
        { id: 'u1', role: 'user', text: 'Draft the spec.', at: '2026-11-24T19:21:00.000Z' },
        { id: 'a1', role: 'agent', text: 'The spec is ready.', at: '2026-11-24T19:22:00.000Z' },
      ];
      renderPanel(agentStep({
        stepType: 'interactive-agent',
        status: 'completed',
        outputInline: { output: '{"files":[]}', reportMd: '# Export spec' },
      }));
      expect(screen.getByTestId('playbook-cursor-agent-harness')).toHaveTextContent('Draft the spec.');
      expect(screen.getByTestId('playbook-step-result')).toHaveTextContent('# Export spec');
    });

    it('shows a finished approval with the name of the person and what was reviewed', () => {
      render(
        <PlaybookLiveStepPanel
          project="Apex"
          runId="run-1"
          report="Export only matching releases."
          step={agentStep({
            stepType: 'approval-gate',
            status: 'completed',
            outputInline: { decision: 'approved', decidedBy: 'user-9' },
            people: { 'user-9': 'Dana Reyes' },
          })}
        />,
      );
      expect(screen.getByTestId('playbook-step-summary')).toHaveTextContent('Dana Reyes');
      expect(screen.getByTestId('playbook-step-reviewed')).toHaveTextContent('Export only matching releases.');
    });

    it('links the issue a connector step filed, and never a link that is not http', () => {
      const { unmount } = renderPanel(agentStep({
        stepType: 'connector', status: 'completed', outputInline: { issueNumber: 360, issueUrl: 'https://github.com/a/b/issues/360' },
      }));
      expect(screen.getByRole('link', { name: 'Issue #360' })).toHaveAttribute('href', 'https://github.com/a/b/issues/360');
      unmount();
      renderPanel(agentStep({
        stepType: 'connector', status: 'completed', outputInline: { issueUrl: 'javascript:alert(1)' },
      }));
      expect(screen.queryByTestId('playbook-step-links')).not.toBeInTheDocument();
    });

    it('says what a build step is doing before its agent sends anything', () => {
      const build = agentStep({
        stepType: 'cloud-agent', status: 'suspended', outputInline: null, agentRunId: 'agent-run-8', resumeToken: 'session-8',
      });
      const { unmount } = renderPanel(build);
      expect(screen.getByTestId('playbook-cloud-agent-now')).toHaveTextContent('Starting the agent…');
      unmount();

      mockCloudStream = { events: [], isConnected: true, error: null };
      renderPanel(build);
      expect(screen.getByTestId('playbook-cloud-agent-now')).toHaveTextContent('Setting up the agent workspace…');
      mockCloudStream = { events: [], isConnected: false, error: null };
    });

    it('shows a working build agent as Working before it sends any event', () => {
      const build = agentStep({
        stepType: 'cloud-agent', status: 'suspended', outputInline: null, agentRunId: 'agent-run-8', resumeToken: 'session-8',
      });
      const active = () => screen.getByRole('list', { name: 'Progress' }).querySelector('[data-state="active"]');
      mockAgentRun = { status: 'queued', label: 'Queued' };
      const { unmount } = renderPanel(build);
      expect(active()).toHaveTextContent('Queued');
      unmount();
      mockAgentRun = { status: 'running', label: 'Working' };
      renderPanel(build);
      expect(active()).toHaveTextContent('Working');
    });

    it('opens a build step on the replies, with the reasoning behind its filter', () => {
      mockCloudStream = {
        isConnected: true,
        error: null,
        events: [
          { id: 'e1', kind: 'thinking', title: 'Thinking', detail: 'Private reasoning.', at: '2026-11-24T19:21:00.000Z' },
          { id: 'e2', kind: 'assistant', title: 'Agent', detail: 'I will add a test.', at: '2026-11-24T19:21:05.000Z' },
        ],
      };
      renderPanel(agentStep({
        stepType: 'cloud-agent', status: 'suspended', outputInline: null, agentRunId: 'agent-run-8', resumeToken: 'session-8',
      }));
      const log = screen.getByTestId('playbook-step-log');
      expect(log).toHaveTextContent('I will add a test.');
      expect(log).not.toHaveTextContent('Private reasoning.');
      mockCloudStream = { events: [], isConnected: false, error: null };
    });

    it('keeps every message of a chat that has ended', () => {
      mockActivityThreadId = 'thread-1';
      mockConversation = [
        { id: 'u1', role: 'user', text: 'Draft the notes.', at: '2026-11-24T19:21:00.000Z' },
        { id: 'a1', role: 'agent', text: 'Done.', at: '2026-11-24T19:22:00.000Z' },
      ];
      renderPanel(agentStep({ stepType: 'interactive-agent', status: 'completed', outputInline: { output: 'Done.' } }));
      expect(screen.getByTestId('playbook-cursor-agent-harness')).toHaveTextContent('Draft the notes.');
    });

    it('shows why an autonomous agent failed, once', () => {
      mockActivityThreadId = 'cursor-thread-42';
      mockUseAgentChatSession.mockReturnValue(sessionState({
        lastFailure: { runId: 'r1', reason: 'Model quota reached.', failedAt: '2026-11-24T19:22:00.000Z' },
      }));
      renderPanel(agentStep({ status: 'failed', outputInline: { error: 'Model quota reached.' } }));
      expect(screen.getAllByText('Model quota reached.')).toHaveLength(1);
      expect(screen.getByRole('alert')).toHaveTextContent('This step failed.');
    });

    it('sums up a notify step with who was told', () => {
      renderPanel(agentStep({
        stepType: 'notify',
        status: 'completed',
        outputInline: { deliveries: [{ recipientUserId: 'dana', teamsRequested: false }] },
      }));
      const summary = screen.getByTestId('playbook-step-summary');
      expect(summary).toHaveTextContent('Who was told');
      expect(summary).toHaveTextContent('dana');
    });

    it('sums up a branch step with its result', () => {
      renderPanel(agentStep({
        stepType: 'branch', status: 'completed', outputInline: { matched: false, continuation: 'rework' },
      }));
      const summary = screen.getByTestId('playbook-step-summary');
      expect(summary).toHaveTextContent('Condition metNo');
      expect(summary).toHaveTextContent('Nextrework');
    });
  });
});
