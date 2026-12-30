import {
  friendlyChatProgressLabel,
  friendlyChatErrorMessage,
  friendlyDurableInteractiveLimitError,
  friendlyToolActivityLabel,
  toolLogTitle,
} from '../../../shared/utils/chatProgressCopy';

describe('friendlyChatProgressLabel', () => {
  it('maps native/MCP file reads to Reading', () => {
    expect(friendlyChatProgressLabel('mcp:get_skill_file running')).toBe(
      'Reading…'
    );
    expect(friendlyChatProgressLabel('get_skill_file started')).toBe(
      'Reading…'
    );
    expect(
      friendlyChatProgressLabel('github-repo:get_skill_file running')
    ).toBe('Reading…');
  });

  it('maps tree walk and search', () => {
    expect(friendlyChatProgressLabel('mcp:list_repo_dir running')).toBe(
      'Listing…'
    );
    expect(friendlyChatProgressLabel('mcp:search_repo_code running')).toBe(
      'Searching…'
    );
  });

  it('maps actor and mirror stage labels', () => {
    expect(
      friendlyChatProgressLabel('Queued — waiting for available worker', 'queued')
    ).toBe('Starting…');
    expect(friendlyChatProgressLabel('Starting…', 'dispatched')).toBe(
      'Starting…'
    );
    expect(
      friendlyChatProgressLabel('Waiting for your other chat to finish', 'queued')
    ).toBe('Waiting for your other chat to finish');
    expect(friendlyChatProgressLabel('Preparing project repository…')).toBe(
      'Loading…'
    );
    expect(friendlyChatProgressLabel('Refreshing the repository mirror…')).toBe(
      'Loading…'
    );
  });

  it('maps durable per-user limit codes to exact copy', () => {
    expect(friendlyDurableInteractiveLimitError('USER_INTERACTIVE_LIMIT')).toBe(
      'You already have as many AI turns running or waiting as allowed. Finish or stop one before starting another.',
    );
    expect(friendlyDurableInteractiveLimitError('USER_AGENTIC_LIMIT')).toBe(
      'You already have as many agentic AI turns running or waiting as allowed. Finish or stop one before starting another.',
    );
    expect(friendlyDurableInteractiveLimitError('OTHER')).toBeNull();
  });

  it('is idempotent on already-friendly copy', () => {
    expect(friendlyChatProgressLabel('Reading…')).toBe('Reading…');
  });

  it('leaves unrelated worker labels alone', () => {
    expect(friendlyChatProgressLabel('Running focused tests', 'testing')).toBe(
      'Running focused tests'
    );
  });

  it('uses phase copy when detail is empty', () => {
    expect(friendlyChatProgressLabel(undefined, 'analysis')).toBe('Thinking…');
    expect(friendlyChatProgressLabel(null, 'planning')).toBe('Planning…');
  });

  it('keeps grounding failure copy', () => {
    expect(
      friendlyChatProgressLabel(
        'Repository preparation timed out. Please retry.',
        'setup'
      )
    ).toBe('Repository preparation timed out. Please retry.');
  });
});

describe('friendlyToolActivityLabel', () => {
  it('names the kind of work for native tools', () => {
    expect(friendlyToolActivityLabel('grep')).toBe('Searching the codebase');
    expect(friendlyToolActivityLabel('glob')).toBe('Browsing folders');
    expect(friendlyToolActivityLabel('read')).toBe('Reading files');
    expect(friendlyToolActivityLabel('shell')).toBe('Running a command');
  });

  it('uses the underlying tool name for MCP calls', () => {
    expect(
      friendlyToolActivityLabel('mcp', { toolName: 'search_repo_code', keys: ['query'] }),
    ).toBe('Searching the codebase');
    expect(friendlyToolActivityLabel('mcp', { toolName: 'create_work_item' })).toBe(
      'Create work item',
    );
    expect(friendlyToolActivityLabel('mcp:list_applications')).toBe('Listing applications');
    expect(friendlyToolActivityLabel('mcp', { toolName: 'listAllApplications' })).toBe(
      'Listing applications',
    );
    expect(friendlyToolActivityLabel('mcp', { toolName: 'aggregateEntityUsage' })).toBe(
      'Aggregating entity usage',
    );
    expect(friendlyToolActivityLabel('mcp', { toolName: 'entityUsage' })).toBe(
      'Querying entity usage',
    );
    expect(friendlyToolActivityLabel('mcp:whoami')).toBe('Checking account');
    expect(friendlyChatProgressLabel('mcp:list_applications completed')).toBe(
      'Listing applications',
    );
    expect(friendlyChatProgressLabel('mcp:listAllApplications running')).toBe(
      'Listing applications',
    );
  });

  it.each([
    ['grep_search', 'Searching the codebase'], ['file_search', 'Searching the codebase'], ['find_files', 'Searching the codebase'],
    ['run_terminal_cmd', 'Running a command'], ['bash', 'Running a command'], ['execute_command', 'Running a command'],
    ['edit_file', 'Editing files'], ['StrReplace', 'Editing files'], ['str_replace_based_edit_tool', 'Editing files'],
    ['apply_patch', 'Editing files'], ['search_replace', 'Editing files'], ['create_file', 'Editing files'],
    ['view_file', 'Reading files'], ['readFile', 'Reading files'], ['list_directory', 'Browsing folders'],
    ['await', 'Waiting for a command'], ['TodoWrite', 'Updating the plan'], ['read_lints', 'Checking the code'],
    ['WebSearch', 'Searching the web'], ['web_fetch', 'Reading a web page'], ['spawn_subagent', 'Working on a subtask'],
  ])('names the work of %s from any agent product', (name, label) => {
    expect(friendlyToolActivityLabel(name)).toBe(label);
  });

  it('does not call other work a code search or a file change', () => {
    expect(friendlyToolActivityLabel('create_issue')).toBe('Create issue');
    expect(friendlyToolActivityLabel('search_issues')).toBe('Searching issues');
    expect(friendlyToolActivityLabel('mcp:search')).toBe('Search');
  });

  it('never puts a raw tool name in a log', () => {
    expect(toolLogTitle('something_new')).toBe('Using a tool');
    expect(toolLogTitle('grep_search')).toBe('Searching the codebase');
  });

  it('falls back for unknown tools', () => {
    expect(friendlyToolActivityLabel('something_new')).toBe('Working…');
  });
});

describe('friendlyChatErrorMessage', () => {
  it('turns durable admission codes into guidance', () => {
    expect(friendlyChatErrorMessage('INTERACTIVE_V2_SKILL_UNAVAILABLE')).toMatch(/Project Settings/);
    expect(friendlyChatErrorMessage('INTERACTIVE_V2_GROUNDING_UNAVAILABLE')).toMatch(/repository/);
    expect(friendlyChatErrorMessage('Agent is already running')).toMatch(/already in progress/);
  });

  it('keeps the existing per-user limit copy', () => {
    expect(friendlyChatErrorMessage('USER_AGENTIC_LIMIT')).toBe(
      friendlyDurableInteractiveLimitError('USER_AGENTIC_LIMIT'),
    );
  });

  it('explains deadlines, blocked models, and raw turn failures', () => {
    expect(friendlyChatErrorMessage('Interactive absolute deadline exceeded')).toMatch(/too long/);
    expect(
      friendlyChatErrorMessage('Interactive turn exceeded its absolute deadline'),
    ).toMatch(/too long/);
    expect(friendlyChatErrorMessage('Interactive first event deadline exceeded')).toBe(
      "The AI didn't start answering in time. Please retry.",
    );
    expect(
      friendlyChatErrorMessage(
        'Interactive turn failed: Error: Interactive turn ended with status: error: Model Blocked for team',
      ),
    ).toMatch(/model isn't allowed/);
    expect(
      friendlyChatErrorMessage('Interactive turn failed: AiRunCallbackError: AI run callback failed (500)'),
    ).toBe('Something went wrong while answering. Please retry.');
  });

  it('shows one plain message when a lost turn could not be restarted', () => {
    for (const raw of [
      'Interactive agent did not start. Please retry.',
      'Interactive agent stopped responding. Please retry.',
    ]) {
      expect(friendlyChatErrorMessage(raw)).toBe("This answer didn't finish. Please try again.");
    }
  });

  it('passes readable messages through', () => {
    expect(friendlyChatErrorMessage('The selected repository is not available.')).toBe(
      'The selected repository is not available.',
    );
    expect(friendlyChatErrorMessage('')).toBe('Something went wrong. Please retry.');
  });
});
