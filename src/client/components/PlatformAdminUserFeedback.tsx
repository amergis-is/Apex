/**
 * Platform Admin > User Feedback (issue #335). Super-admin view of the overall
 * ratings users give from the Agent Home prompt: KPIs, a 12-week trend, and the
 * written responses. Feedback lives in its own tables and never shows in the
 * Apex Backlog.
 */
import React, { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  useUserFeedbackResponses,
  useUserFeedbackSummary,
  useUserFeedbackTrend,
} from '../hooks/useUserFeedback';
import {
  USER_FEEDBACK_TREND_WEEKS,
  type UserFeedbackRating,
  type UserFeedbackTrendPoint,
} from '../../shared/types/userFeedback';
import { DataGridFilterPills, type DataGridFilterOption } from './DataGridToolbar';
import gridStyles from './DataGrid.module.css';
import styles from './PlatformAdminUserFeedback.module.css';

type RatingFilter = 'all' | '1' | '2' | '3' | '4' | '5';

const RATING_FILTER_OPTIONS: readonly DataGridFilterOption<RatingFilter>[] = [
  { label: 'All', value: 'all' },
  { label: '5', value: '5' },
  { label: '4', value: '4' },
  { label: '3', value: '3' },
  { label: '2', value: '2' },
  { label: '1', value: '1' },
];

const STARS_DESCENDING: readonly UserFeedbackRating[] = [5, 4, 3, 2, 1];

const dateFormatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

function formatWeek(weekStart: string): string {
  return dateFormatter.format(new Date(`${weekStart}T00:00:00.000Z`));
}

function formatRate(rate: number | null): string {
  return rate === null ? '—' : `${Math.round(rate * 100)}%`;
}

interface TrendTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: UserFeedbackTrendPoint & { label: string } }>;
}

const TrendTooltip: React.FC<TrendTooltipProps> = ({ active, payload }) => {
  const point = active ? payload?.[0]?.payload : undefined;
  if (!point) return null;
  return (
    <div className={styles.tooltip}>
      <strong>Week of {point.label}</strong>
      <div>
        {point.averageRating === null ? 'No responses' : `Average ${point.averageRating.toFixed(2)} / 5`}
      </div>
      <div>{point.responseCount} {point.responseCount === 1 ? 'response' : 'responses'}</div>
    </div>
  );
};

export const PlatformAdminUserFeedback: React.FC = () => {
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>('all');
  const rating: UserFeedbackRating | null = ratingFilter === 'all' ? null : (Number(ratingFilter) as UserFeedbackRating);

  const summary = useUserFeedbackSummary();
  const trend = useUserFeedbackTrend();
  const responses = useUserFeedbackResponses(rating);

  const trendData = useMemo(
    () => (trend.data?.points ?? []).map((point) => ({ ...point, label: formatWeek(point.weekStart) })),
    [trend.data],
  );
  const trendHasData = trendData.some((point) => point.responseCount > 0);
  const items = useMemo(() => responses.data?.pages.flatMap((page) => page.items) ?? [], [responses.data]);
  const maxStarCount = Math.max(1, ...STARS_DESCENDING.map((star) => summary.data?.distribution[star] ?? 0));

  return (
    <section className={gridStyles.section} data-testid="user-feedback-admin">
      <div className={gridStyles.header}>
        <div>
          <h2 className={gridStyles.title}>User Feedback</h2>
          <p className={gridStyles.hint}>
            Overall ratings from the Apex home page prompt. Each response shows the sender&apos;s name and email.
          </p>
        </div>
      </div>

      {/* KPIs */}
      {summary.isLoading && <div className={gridStyles.loading} data-testid="user-feedback-admin-kpi-loading">Loading feedback summary…</div>}
      {summary.isError && (
        <div className={gridStyles.error} role="alert" data-testid="user-feedback-admin-kpi-error">
          {summary.error.message}{' '}
          <button type="button" className={gridStyles.buttonGhost} onClick={() => { void summary.refetch(); }} data-testid="user-feedback-admin-kpi-retry">
            Retry
          </button>
        </div>
      )}
      {summary.data && (
        <>
          <div className={styles.kpiGrid} aria-label="Feedback KPIs" role="group">
            <div className={styles.kpiTile} data-testid="user-feedback-admin-kpi-average">
              <span className={styles.kpiLabel}>Average rating</span>
              <span className={styles.kpiValue}>
                {summary.data.averageRating === null ? '—' : summary.data.averageRating.toFixed(2)}
                {summary.data.averageRating !== null && <span className={styles.kpiUnit}> / 5</span>}
              </span>
            </div>
            <div className={styles.kpiTile} data-testid="user-feedback-admin-kpi-count">
              <span className={styles.kpiLabel}>Responses</span>
              <span className={styles.kpiValue}>{summary.data.responseCount}</span>
            </div>
            <div className={styles.kpiTile} data-testid="user-feedback-admin-kpi-rate">
              <span className={styles.kpiLabel}>Response rate</span>
              <span className={styles.kpiValue}>{formatRate(summary.data.responseRate)}</span>
              <span className={styles.kpiHint}>Users who answered, out of users who saw the prompt</span>
            </div>
          </div>

          <div className={styles.card} data-testid="user-feedback-admin-distribution">
            <h3 className={styles.cardTitle}>Ratings by star</h3>
            <ul className={styles.distribution}>
              {STARS_DESCENDING.map((star) => {
                const count = summary.data.distribution[star];
                return (
                  <li key={star} className={styles.distributionRow} data-testid={`user-feedback-admin-distribution-${star}`}>
                    <span className={styles.distributionLabel}>{star} star{star === 1 ? '' : 's'}</span>
                    <span className={styles.distributionTrack} aria-hidden="true">
                      <span className={styles.distributionBar} style={{ width: `${(count / maxStarCount) * 100}%` }} />
                    </span>
                    <span className={styles.distributionCount}>{count}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      )}

      {/* Trend */}
      <div className={styles.card} data-testid="user-feedback-admin-trend">
        <h3 className={styles.cardTitle}>Average rating by week (last {USER_FEEDBACK_TREND_WEEKS} weeks)</h3>
        {trend.isLoading && <div className={gridStyles.loading}>Loading trend…</div>}
        {trend.isError && (
          <div className={gridStyles.error} role="alert" data-testid="user-feedback-admin-trend-error">
            {trend.error.message}{' '}
            <button type="button" className={gridStyles.buttonGhost} onClick={() => { void trend.refetch(); }} data-testid="user-feedback-admin-trend-retry">
              Retry
            </button>
          </div>
        )}
        {trend.data && !trendHasData && (
          <div className={gridStyles.empty} data-testid="user-feedback-admin-trend-empty">
            No responses in the last {USER_FEEDBACK_TREND_WEEKS} weeks.
          </div>
        )}
        {trend.data && trendHasData && (
          <div role="img" aria-label={`Average rating by week for the last ${USER_FEEDBACK_TREND_WEEKS} weeks`} data-testid="user-feedback-admin-trend-chart">
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={trendData} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} tickLine={false} axisLine={false} />
                <YAxis
                  domain={[1, 5]}
                  ticks={[1, 2, 3, 4, 5]}
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                  tickLine={false}
                  axisLine={false}
                />
                {/* data-testid-exempt - chart tooltip is not a control */}
                <Tooltip content={<TrendTooltip />} />
                <Line
                  type="monotone"
                  dataKey="averageRating"
                  stroke="var(--accent-color)"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Written responses */}
      <div className={styles.listHeader}>
        <h3 className={styles.cardTitle}>Responses</h3>
        {/* data-testid-exempt - DataGridFilterPills builds test ids from testIdPrefix */}
        <DataGridFilterPills
          options={RATING_FILTER_OPTIONS}
          value={ratingFilter}
          onChange={setRatingFilter}
          testIdPrefix="user-feedback-admin-filter"
          aria-label="Filter responses by rating"
        />
      </div>

      {responses.isLoading && <div className={gridStyles.loading} data-testid="user-feedback-admin-list-loading">Loading responses…</div>}
      {responses.isError && (
        <div className={gridStyles.error} role="alert" data-testid="user-feedback-admin-list-error">
          {responses.error.message}{' '}
          <button type="button" className={gridStyles.buttonGhost} onClick={() => { void responses.refetch(); }} data-testid="user-feedback-admin-list-retry">
            Retry
          </button>
        </div>
      )}
      {responses.data && items.length === 0 && (
        <div className={gridStyles.empty} data-testid="user-feedback-admin-list-empty">
          {rating === null ? 'No feedback yet.' : `No responses with a rating of ${rating}.`}
        </div>
      )}
      {items.length > 0 && (
        <div className={gridStyles.tableWrap}>
          <table className={gridStyles.table} data-testid="user-feedback-admin-table">
            <thead>
              <tr>
                <th scope="col">Rating</th>
                <th scope="col">Feedback</th>
                <th scope="col">Date</th>
                <th scope="col">User</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} data-testid={`user-feedback-admin-row-${item.id}`}>
                  <td className={styles.ratingCell}>{item.rating} / 5</td>
                  <td className={styles.commentCell}>
                    {item.comment ?? <span className={styles.noComment}>No written feedback</span>}
                  </td>
                  <td className={styles.dateCell}>{new Date(item.createdAt).toLocaleString()}</td>
                  <td>
                    <div className={styles.userName}>{item.userName}</div>
                    {item.userEmail && item.userEmail !== item.userName && (
                      <div className={styles.userEmail}>{item.userEmail}</div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {responses.hasNextPage && (
        <button
          type="button"
          className={gridStyles.loadMore}
          onClick={() => { void responses.fetchNextPage(); }}
          disabled={responses.isFetchingNextPage}
          data-testid="user-feedback-admin-load-more"
        >
          {responses.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </section>
  );
};

export default PlatformAdminUserFeedback;
