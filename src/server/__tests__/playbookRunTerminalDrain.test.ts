/**
 * A run that leaves a capacity slot starts the oldest queued run for its project right away.
 * The check is one query. The full drain runs only when that query finds a queued run.
 */
const selectQueuedRows = jest.fn();
const drainTransaction = jest.fn();

jest.mock('../db', () => ({ __esModule: true, default: { end: jest.fn(), on: jest.fn() } }));

jest.mock('../db/drizzle', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({ limit: (...a: unknown[]) => selectQueuedRows(...a) }),
      }),
    }),
    // The drain claims the next queued run in one transaction. No row here means nothing starts.
    transaction: (...a: unknown[]) => drainTransaction(...a),
  },
}));

jest.mock('../services/playbookAdvanceService', () => ({ beginRun: jest.fn() }));
jest.mock('../services/playbookSpendPolicyService', () => ({
  playbookSpendPolicyService: { assertAdmission: jest.fn() },
}));

import { drainQueuedRunsAfterTerminal } from '../services/playbookRunService';

/** Lets the fire-and-forget check finish before the test asserts. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

beforeEach(() => {
  selectQueuedRows.mockReset();
  drainTransaction.mockReset();
  drainTransaction.mockResolvedValue(null);
});

describe('a finished run frees its slot for the queue', () => {
  it('starts the drain when the project has a queued run', async () => {
    selectQueuedRows.mockResolvedValue([{ id: 'run-queued' }]);

    drainQueuedRunsAfterTerminal('Apex');
    await settle();

    expect(selectQueuedRows).toHaveBeenCalledWith(1);
    expect(drainTransaction).toHaveBeenCalledTimes(1);
  });

  it('skips the drain when the project has no queued run', async () => {
    selectQueuedRows.mockResolvedValue([]);

    drainQueuedRunsAfterTerminal('Apex');
    await settle();

    expect(drainTransaction).not.toHaveBeenCalled();
  });

  it('does not throw to the caller when the check fails', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    selectQueuedRows.mockRejectedValue(new Error('db down'));

    expect(() => drainQueuedRunsAfterTerminal('Apex')).not.toThrow();
    await settle();

    expect(error).toHaveBeenCalledWith(expect.stringContaining('Apex'), expect.any(Error));
    error.mockRestore();
  });
});
