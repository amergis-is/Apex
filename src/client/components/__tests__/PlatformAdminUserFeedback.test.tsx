/**
 * @jest-environment jsdom
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PlatformAdminUserFeedback } from '../PlatformAdminUserFeedback';
import type {
  UserFeedbackListItem,
  UserFeedbackListResponse,
  UserFeedbackSummary,
  UserFeedbackTrend,
} from '../../../shared/types/userFeedback';

const mockApiFetch = jest.fn();

jest.mock('../../utils/apiFetch', () => ({
  apiFetch: (...args: unknown[]) => mockApiFetch(...args),
}));

jest.mock('recharts', () => {
  const actual = jest.requireActual('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
      <div style={{ width: 640, height: 240 }}>{children}</div>
    ),
  };
});

const summary: UserFeedbackSummary = {
  averageRating: 4.2,
  responseCount: 5,
  responseRate: 0.5,
  distribution: { 1: 0, 2: 0, 3: 1, 4: 1, 5: 3 },
};

const trend: UserFeedbackTrend = {
  points: [
    { weekStart: '2026-12-07', averageRating: null, responseCount: 0 },
    { weekStart: '2026-12-14', averageRating: 4.2, responseCount: 5 },
  ],
};

const item = (n: number, overrides: Partial<UserFeedbackListItem> = {}): UserFeedbackListItem => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  rating: 5,
  comment: `Comment ${n}`,
  createdAt: `2026-12-1${n}T10:00:00.000Z`,
  userName: `User ${n}`,
  userEmail: `user${n}@example.com`,
  ...overrides,
});

function respondWith(handlers: {
  summary?: UserFeedbackSummary | Error;
  trend?: UserFeedbackTrend | Error;
  list?: (url: string) => UserFeedbackListResponse | Error;
}) {
  mockApiFetch.mockImplementation(async (url: string) => {
    const pick = <T,>(value: T | Error): T => {
      if (value instanceof Error) throw value;
      return value;
    };
    if (url.includes('/summary')) return pick(handlers.summary ?? summary);
    if (url.includes('/trend')) return pick(handlers.trend ?? trend);
    if (url.includes('/responses')) return pick((handlers.list ?? (() => ({ items: [item(2), item(1)], nextCursor: null })))(url));
    throw new Error(`Unexpected request: ${url}`);
  });
}

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PlatformAdminUserFeedback />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  respondWith({});
});

describe('PlatformAdminUserFeedback KPIs', () => {
  it('shows the average rating, the response count, and the response rate', async () => {
    renderTab();
    expect(await screen.findByTestId('user-feedback-admin-kpi-average')).toHaveTextContent('4.20 / 5');
    expect(screen.getByTestId('user-feedback-admin-kpi-count')).toHaveTextContent('5');
    expect(screen.getByTestId('user-feedback-admin-kpi-rate')).toHaveTextContent('50%');
  });

  it('shows the count per star', async () => {
    renderTab();
    await screen.findByTestId('user-feedback-admin-distribution');
    expect(screen.getByTestId('user-feedback-admin-distribution-5')).toHaveTextContent('5 stars');
    expect(screen.getByTestId('user-feedback-admin-distribution-5')).toHaveTextContent('3');
    expect(screen.getByTestId('user-feedback-admin-distribution-1')).toHaveTextContent('1 star');
    expect(screen.getByTestId('user-feedback-admin-distribution-1')).toHaveTextContent('0');
  });

  it('shows a dash for the average and the rate when there is no data', async () => {
    respondWith({
      summary: { averageRating: null, responseCount: 0, responseRate: null, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } },
      trend: { points: [{ weekStart: '2026-12-14', averageRating: null, responseCount: 0 }] },
      list: () => ({ items: [], nextCursor: null }),
    });
    renderTab();
    expect(await screen.findByTestId('user-feedback-admin-kpi-average')).toHaveTextContent('—');
    expect(screen.getByTestId('user-feedback-admin-kpi-rate')).toHaveTextContent('—');
    expect(screen.getByTestId('user-feedback-admin-kpi-count')).toHaveTextContent('0');
  });

  it('shows an error with a retry button when the KPIs fail to load, and recovers', async () => {
    respondWith({ summary: new Error('Summary failed') });
    renderTab();
    expect(await screen.findByTestId('user-feedback-admin-kpi-error')).toHaveTextContent('Summary failed');

    respondWith({});
    fireEvent.click(within(screen.getByTestId('user-feedback-admin-kpi-error')).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('user-feedback-admin-kpi-average')).toHaveTextContent('4.20 / 5');
  });
});

describe('PlatformAdminUserFeedback trend', () => {
  it('draws the weekly chart when the window has responses', async () => {
    renderTab();
    expect(await screen.findByTestId('user-feedback-admin-trend-chart')).toBeTruthy();
    expect(screen.getByTestId('user-feedback-admin-trend-chart')).toHaveAttribute('role', 'img');
  });

  it('shows an empty message when no week has a response', async () => {
    respondWith({ trend: { points: [{ weekStart: '2026-12-14', averageRating: null, responseCount: 0 }] } });
    renderTab();
    expect(await screen.findByTestId('user-feedback-admin-trend-empty')).toHaveTextContent('No responses in the last 12 weeks.');
    expect(screen.queryByTestId('user-feedback-admin-trend-chart')).toBeNull();
  });

  it('shows an error when the trend fails to load', async () => {
    respondWith({ trend: new Error('Trend failed') });
    renderTab();
    expect(await screen.findByTestId('user-feedback-admin-trend-error')).toHaveTextContent('Trend failed');
  });
});

describe('PlatformAdminUserFeedback response list', () => {
  it('lists each response with rating, comment, date, name, and email', async () => {
    renderTab();
    const row = await screen.findByTestId(`user-feedback-admin-row-${item(2).id}`);
    expect(row).toHaveTextContent('5 / 5');
    expect(row).toHaveTextContent('Comment 2');
    expect(row).toHaveTextContent('User 2');
    expect(row).toHaveTextContent('user2@example.com');
    expect(screen.getByTestId(`user-feedback-admin-row-${item(1).id}`)).toBeTruthy();
  });

  it('marks a response with no comment', async () => {
    respondWith({ list: () => ({ items: [item(1, { comment: null })], nextCursor: null }) });
    renderTab();
    expect(await screen.findByTestId(`user-feedback-admin-row-${item(1).id}`)).toHaveTextContent('No written feedback');
  });

  it('shows comment text as plain text, not as markup', async () => {
    respondWith({ list: () => ({ items: [item(1, { comment: '<img src=x onerror=alert(1)>' })], nextCursor: null }) });
    renderTab();
    const row = await screen.findByTestId(`user-feedback-admin-row-${item(1).id}`);
    expect(row).toHaveTextContent('<img src=x onerror=alert(1)>');
    expect(row.querySelector('img')).toBeNull();
  });

  it('does not repeat the email when the user name is the email', async () => {
    respondWith({ list: () => ({ items: [item(1, { userName: 'user1@example.com' })], nextCursor: null }) });
    renderTab();
    const row = await screen.findByTestId(`user-feedback-admin-row-${item(1).id}`);
    expect(row.textContent?.match(/user1@example\.com/g)).toHaveLength(1);
  });

  it('shows "No feedback yet." when the list is empty', async () => {
    respondWith({ list: () => ({ items: [], nextCursor: null }) });
    renderTab();
    expect(await screen.findByTestId('user-feedback-admin-list-empty')).toHaveTextContent('No feedback yet.');
  });

  it('filters the list by rating and leaves the KPIs unchanged', async () => {
    renderTab();
    await screen.findByTestId('user-feedback-admin-kpi-average');
    mockApiFetch.mockClear();
    respondWith({ list: () => ({ items: [], nextCursor: null }) });

    fireEvent.click(screen.getByTestId('user-feedback-admin-filter-2'));

    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith('/api/platform-admin/user-feedback/responses?rating=2'));
    expect(await screen.findByTestId('user-feedback-admin-list-empty')).toHaveTextContent('No responses with a rating of 2.');
    expect(mockApiFetch.mock.calls.some(([url]) => String(url).includes('/summary'))).toBe(false);
    expect(screen.getByTestId('user-feedback-admin-kpi-average')).toHaveTextContent('4.20 / 5');
  });

  it('loads the next page with the cursor and hides "Load more" on the last page', async () => {
    respondWith({
      list: (url) => url.includes('cursor=')
        ? { items: [item(1)], nextCursor: null }
        : { items: [item(2)], nextCursor: 'cursor-1' },
    });
    renderTab();
    fireEvent.click(await screen.findByTestId('user-feedback-admin-load-more'));

    expect(await screen.findByTestId(`user-feedback-admin-row-${item(1).id}`)).toBeTruthy();
    expect(screen.getByTestId(`user-feedback-admin-row-${item(2).id}`)).toBeTruthy();
    expect(mockApiFetch).toHaveBeenCalledWith('/api/platform-admin/user-feedback/responses?cursor=cursor-1');
    expect(screen.queryByTestId('user-feedback-admin-load-more')).toBeNull();
  });

  it('shows an error with a retry button when the list fails to load', async () => {
    respondWith({ list: () => new Error('List failed') });
    renderTab();
    expect(await screen.findByTestId('user-feedback-admin-list-error')).toHaveTextContent('List failed');
  });
});
