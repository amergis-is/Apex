/**
 * @jest-environment jsdom
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { UserFeedbackPrompt } from '../UserFeedbackPrompt';

const mockApiFetch = jest.fn();
const mockUseFeatureFlag = jest.fn();

jest.mock('../../utils/apiFetch', () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

jest.mock('../../hooks/useFeatureFlags', () => ({
  useFeatureFlag: (...args: unknown[]) => mockUseFeatureFlag(...args),
}));

const PROJECT = 'proj-alpha';

function renderPrompt(isActive = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <UserFeedbackPrompt project={PROJECT} isActive={isActive} />
    </QueryClientProvider>,
  );
}

/** URLs the component called, as "METHOD path" strings. */
function calls(): string[] {
  return mockApiFetch.mock.calls.map(([url, init]) => {
    const method = (init as { method?: string } | undefined)?.method ?? 'GET';
    return `${method} ${String(url).split('?')[0]}`;
  });
}

function respond(eligible: boolean) {
  mockApiFetch.mockImplementation(async (url: string, init?: { method?: string }) => {
    if (String(url).startsWith('/api/user-feedback/prompt?')) return { eligible };
    if (String(url).includes('/responses')) return { ok: true };
    if (init?.method === 'POST') return undefined;
    return undefined;
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUseFeatureFlag.mockReturnValue(true);
  respond(true);
});

afterEach(() => {
  jest.useRealTimers();
});

describe('UserFeedbackPrompt visibility', () => {
  it('renders nothing and asks the server nothing when the flag is off', () => {
    mockUseFeatureFlag.mockReturnValue(false);
    renderPrompt();
    expect(screen.queryByTestId('user-feedback-prompt')).toBeNull();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it('renders nothing and records nothing when the user is not eligible', async () => {
    respond(false);
    renderPrompt();
    await waitFor(() => expect(calls()).toContain('GET /api/user-feedback/prompt'));
    expect(screen.queryByTestId('user-feedback-prompt')).toBeNull();
    expect(calls()).not.toContain('POST /api/user-feedback/prompt/shown');
  });

  it('renders nothing and asks nothing while Home is hidden', () => {
    renderPrompt(false);
    expect(screen.queryByTestId('user-feedback-prompt')).toBeNull();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it('shows the prompt for an eligible user and records "shown" once', async () => {
    const { rerender } = renderPrompt();
    expect(await screen.findByTestId('user-feedback-prompt')).toBeTruthy();
    await waitFor(() => expect(calls()).toContain('POST /api/user-feedback/prompt/shown'));

    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <UserFeedbackPrompt project={PROJECT} isActive />
      </QueryClientProvider>,
    );
    expect(calls().filter((call) => call === 'POST /api/user-feedback/prompt/shown')).toHaveLength(1);
  });

  it('tells the user that admins see their name and email', async () => {
    renderPrompt();
    expect(await screen.findByTestId('user-feedback-notice')).toHaveTextContent(
      'Apex admins see your name and email with your response.',
    );
  });
});

describe('UserFeedbackPrompt form', () => {
  it('keeps Send disabled until a rating is chosen, and shows the comment field after', async () => {
    renderPrompt();
    const submit = await screen.findByTestId('user-feedback-submit');
    expect(submit).toBeDisabled();
    expect(screen.queryByTestId('user-feedback-comment')).toBeNull();

    fireEvent.click(screen.getByTestId('user-feedback-rating-4'));
    expect(submit).toBeEnabled();
    expect(screen.getByTestId('user-feedback-comment')).toBeTruthy();
    expect(screen.getByTestId('user-feedback-counter')).toHaveTextContent('0/2000');
  });

  it('offers a labeled group of five radio buttons', async () => {
    renderPrompt();
    await screen.findByTestId('user-feedback-prompt');
    expect(screen.getByRole('group', { name: /overall rating/i })).toBeTruthy();
    expect(screen.getAllByRole('radio')).toHaveLength(5);
  });

  it('limits the comment to 2,000 characters and shows a counter', async () => {
    renderPrompt();
    await screen.findByTestId('user-feedback-prompt');
    fireEvent.click(screen.getByTestId('user-feedback-rating-3'));
    const comment = screen.getByTestId('user-feedback-comment') as HTMLTextAreaElement;
    expect(comment.maxLength).toBe(2000);
    fireEvent.change(comment, { target: { value: 'Works well' } });
    expect(screen.getByTestId('user-feedback-counter')).toHaveTextContent('10/2000');
  });

  it('sends the rating and the trimmed comment, then shows a thank-you', async () => {
    renderPrompt();
    await screen.findByTestId('user-feedback-prompt');
    fireEvent.click(screen.getByTestId('user-feedback-rating-5'));
    fireEvent.change(screen.getByTestId('user-feedback-comment'), { target: { value: '  Love it.  ' } });
    fireEvent.click(screen.getByTestId('user-feedback-submit'));

    expect(await screen.findByTestId('user-feedback-thanks')).toBeTruthy();
    const post = mockApiFetch.mock.calls.find(([url]) => String(url).includes('/responses'));
    expect(JSON.parse((post![1] as { body: string }).body)).toEqual({ rating: 5, comment: 'Love it.' });
  });

  it('sends only the rating when the comment is empty', async () => {
    renderPrompt();
    await screen.findByTestId('user-feedback-prompt');
    fireEvent.click(screen.getByTestId('user-feedback-rating-2'));
    fireEvent.change(screen.getByTestId('user-feedback-comment'), { target: { value: '   ' } });
    fireEvent.click(screen.getByTestId('user-feedback-submit'));

    await screen.findByTestId('user-feedback-thanks');
    const post = mockApiFetch.mock.calls.find(([url]) => String(url).includes('/responses'));
    expect(JSON.parse((post![1] as { body: string }).body)).toEqual({ rating: 2 });
  });

  it('closes the thank-you message after five seconds', async () => {
    jest.useFakeTimers();
    renderPrompt();
    await screen.findByTestId('user-feedback-prompt');
    fireEvent.click(screen.getByTestId('user-feedback-rating-4'));
    fireEvent.click(screen.getByTestId('user-feedback-submit'));
    await screen.findByTestId('user-feedback-thanks');

    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(screen.queryByTestId('user-feedback-prompt')).toBeNull();
  });

  it('disables Send while the request runs, so a double click sends once', async () => {
    let finish: (value: unknown) => void = () => undefined;
    mockApiFetch.mockImplementation((url: string) => {
      if (String(url).startsWith('/api/user-feedback/prompt?')) return Promise.resolve({ eligible: true });
      if (String(url).includes('/responses')) return new Promise((resolve) => { finish = resolve; });
      return Promise.resolve(undefined);
    });
    renderPrompt();
    await screen.findByTestId('user-feedback-prompt');
    fireEvent.click(screen.getByTestId('user-feedback-rating-3'));
    fireEvent.click(screen.getByTestId('user-feedback-submit'));
    await waitFor(() => expect(screen.getByTestId('user-feedback-submit')).toBeDisabled());
    fireEvent.click(screen.getByTestId('user-feedback-submit'));

    expect(calls().filter((call) => call === 'POST /api/user-feedback/responses')).toHaveLength(1);
    await act(async () => finish({ ok: true }));
  });

  it('keeps the form and shows the server message when sending fails', async () => {
    mockApiFetch.mockImplementation((url: string) => {
      if (String(url).startsWith('/api/user-feedback/prompt?')) return Promise.resolve({ eligible: true });
      if (String(url).includes('/responses')) return Promise.reject(new Error('You already sent feedback recently.'));
      return Promise.resolve(undefined);
    });
    renderPrompt();
    await screen.findByTestId('user-feedback-prompt');
    fireEvent.click(screen.getByTestId('user-feedback-rating-1'));
    fireEvent.change(screen.getByTestId('user-feedback-comment'), { target: { value: 'Needs work' } });
    fireEvent.click(screen.getByTestId('user-feedback-submit'));

    expect(await screen.findByTestId('user-feedback-error')).toHaveTextContent('You already sent feedback recently.');
    expect((screen.getByTestId('user-feedback-comment') as HTMLTextAreaElement).value).toBe('Needs work');
    expect(screen.queryByTestId('user-feedback-thanks')).toBeNull();
  });
});

describe('UserFeedbackPrompt dismissal', () => {
  it('tells the server and hides the prompt when the user clicks the close button', async () => {
    renderPrompt();
    fireEvent.click(await screen.findByTestId('user-feedback-dismiss'));
    expect(screen.queryByTestId('user-feedback-prompt')).toBeNull();
    await waitFor(() => expect(calls()).toContain('POST /api/user-feedback/prompt/dismiss'));
  });

  it('does the same for "Not now"', async () => {
    renderPrompt();
    fireEvent.click(await screen.findByTestId('user-feedback-not-now'));
    expect(screen.queryByTestId('user-feedback-prompt')).toBeNull();
    await waitFor(() => expect(calls()).toContain('POST /api/user-feedback/prompt/dismiss'));
  });

  it('dismisses with the Escape key', async () => {
    renderPrompt();
    const prompt = await screen.findByTestId('user-feedback-prompt');
    fireEvent.keyDown(prompt, { key: 'Escape' });
    expect(screen.queryByTestId('user-feedback-prompt')).toBeNull();
    await waitFor(() => expect(calls()).toContain('POST /api/user-feedback/prompt/dismiss'));
  });
});
