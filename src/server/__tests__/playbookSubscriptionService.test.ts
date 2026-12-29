/**
 * Part 4 item #5, layer 2: per-user watch or mute setting for one Playbook.
 *
 * The database is mocked. Each test queues the rows the next select should return.
 */
const mockSelectQueue: unknown[][] = [];
const mockOnConflictDoUpdate = jest.fn().mockResolvedValue(undefined);
const mockInsertValues = jest.fn((_values: unknown) => ({ onConflictDoUpdate: mockOnConflictDoUpdate }));
const mockSelect = jest.fn();

jest.mock('../db/drizzle', () => ({
  db: {
    select: () => mockSelect(),
    insert: () => ({ values: (values: unknown) => mockInsertValues(values) }),
  },
}));

import {
  listMutedUserIds,
  PlaybookSubscriptionError,
  setPlaybookSubscriptionMode,
} from '../services/playbookSubscriptionService';

const PROJECT = 'Apex';
const DEFINITION_ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  jest.clearAllMocks();
  mockSelectQueue.length = 0;
  mockSelect.mockImplementation(() => {
    const rows = mockSelectQueue.shift() ?? [];
    const chain = {
      from: () => chain,
      innerJoin: () => chain,
      where: () => Promise.resolve(rows),
    };
    return chain;
  });
});

describe('setPlaybookSubscriptionMode', () => {
  it('rejects a mode that is not watching or muted before it touches the database', async () => {
    const error = await setPlaybookSubscriptionMode({
      project: PROJECT,
      userId: 'user-1',
      definitionId: DEFINITION_ID,
      mode: 'default',
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PlaybookSubscriptionError);
    expect(error).toMatchObject({ status: 400 });
    expect(mockSelect).not.toHaveBeenCalled();
  });

  it('answers 404 for a malformed definition id without querying the database', async () => {
    await expect(
      setPlaybookSubscriptionMode({ project: PROJECT, userId: 'user-1', definitionId: 'nope', mode: 'muted' }),
    ).rejects.toMatchObject({ status: 404 });
    expect(mockSelect).not.toHaveBeenCalled();
  });

  it('answers 404 when the Playbook is in another project', async () => {
    mockSelectQueue.push([]);

    await expect(
      setPlaybookSubscriptionMode({ project: 'Other', userId: 'user-1', definitionId: DEFINITION_ID, mode: 'muted' }),
    ).rejects.toMatchObject({ status: 404 });
    expect(mockInsertValues).not.toHaveBeenCalled();
  });

  it('saves the user row, replacing the mode when one already exists', async () => {
    mockSelectQueue.push([{ id: DEFINITION_ID }]);

    await expect(
      setPlaybookSubscriptionMode({ project: PROJECT, userId: 'user-1', definitionId: DEFINITION_ID, mode: 'muted' }),
    ).resolves.toEqual({ definitionId: DEFINITION_ID, mode: 'muted' });

    expect(mockInsertValues).toHaveBeenCalledWith({
      userId: 'user-1',
      definitionId: DEFINITION_ID,
      mode: 'muted',
    });
    expect(mockOnConflictDoUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ set: expect.objectContaining({ mode: 'muted' }) }),
    );
  });
});

describe('listMutedUserIds', () => {
  it('returns an empty set without querying when there are no users', async () => {
    await expect(listMutedUserIds(DEFINITION_ID, [])).resolves.toEqual(new Set());
    expect(mockSelect).not.toHaveBeenCalled();
  });

  it('returns only the users who muted the Playbook', async () => {
    mockSelectQueue.push([{ userId: 'user-2' }]);

    await expect(listMutedUserIds(DEFINITION_ID, ['user-1', 'user-2'])).resolves.toEqual(new Set(['user-2']));
  });
});
