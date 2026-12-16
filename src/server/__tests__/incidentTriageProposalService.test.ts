import { getThread } from '../services/chatAgentService';
import {
  confirmIncidentProposal,
  discardIncidentProposal,
  IncidentProposalError,
  listIncidentProposals,
  proposeServiceNowUpdate,
} from '../services/incidentTriageProposalService';
import { updateIncidentInServiceNow } from '../services/incidentTriageWorkbench';

interface ProposalDbState {
  rows: Array<Record<string, unknown>>;
  inserts: Array<Record<string, unknown>>;
  updates: Array<Record<string, unknown>>;
}

jest.mock('../db/drizzle', () => {
  const state: ProposalDbState = { rows: [], inserts: [], updates: [] };
  const db = {
    query: {
      incidentTriageProposals: {
        findFirst: jest.fn(async () => state.rows[0]),
        findMany: jest.fn(async () => state.rows),
      },
    },
    insert: jest.fn(() => ({
      values(values: Record<string, unknown>) {
        state.inserts.push(values);
        return { returning: () => Promise.resolve([{ id: 'proposal-new' }]) };
      },
    })),
    update: jest.fn(() => {
      let values: Record<string, unknown> = {};
      const chain = {
        set(next: Record<string, unknown>) {
          values = next;
          state.updates.push(next);
          return chain;
        },
        where: () => chain,
        returning: () => Promise.resolve([{ ...(state.rows[0] ?? {}), ...values }]),
      };
      return chain;
    }),
  };
  return { db, __proposalDbMock: state };
});

jest.mock('../services/chatAgentService', () => ({
  getThread: jest.fn(),
}));

jest.mock('../services/incidentTriageWorkbench', () => ({
  MAX_NOTE_LENGTH: 10_000,
  updateIncidentInServiceNow: jest.fn(),
}));

const INCIDENT_ID = '11111111-1111-4111-8111-111111111111';
const THREAD_ID = '22222222-2222-4222-8222-222222222222';
const PROPOSAL_ID = '33333333-3333-4333-8333-333333333333';

const mockGetThread = getThread as jest.Mock;
const mockUpdate = updateIncidentInServiceNow as jest.Mock;
const dbState = (jest.requireMock('../db/drizzle') as {
  __proposalDbMock: ProposalDbState;
}).__proposalDbMock;

function thread(overrides: Partial<{ userId: string; project: string; incidentId: string | undefined }> = {}) {
  return {
    id: THREAD_ID,
    userId: overrides.userId ?? 'user-1',
    kickoff: {
      project: overrides.project ?? 'Maxim',
      incidentTriageIncidentId: 'incidentId' in overrides ? overrides.incidentId : INCIDENT_ID,
    },
  };
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: PROPOSAL_ID,
    threadId: THREAD_ID,
    incidentId: INCIDENT_ID,
    fields: { short_description: 'New summary' },
    workNote: 'Checked the logs.',
    reason: 'Summary is out of date.',
    status: 'pending',
    error: null,
    createdBy: 'user-1',
    decidedBy: null,
    createdAt: '2026-12-16T10:00:00.000Z',
    decidedAt: null,
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  dbState.rows = [];
  dbState.inserts = [];
  dbState.updates = [];
  mockGetThread.mockResolvedValue(thread());
});

describe('proposeServiceNowUpdate', () => {
  it('stores a pending proposal with trimmed text and returns a receipt', async () => {
    const receipt = await proposeServiceNowUpdate({
      threadId: THREAD_ID,
      fields: { short_description: 'New summary' },
      workNote: '  Checked the logs.  ',
      reason: '  Summary is out of date.  ',
    });

    expect(receipt).toMatchObject({ proposalId: 'proposal-new', status: 'pending' });
    expect(dbState.inserts[0]).toMatchObject({
      threadId: THREAD_ID,
      incidentId: INCIDENT_ID,
      fields: { short_description: 'New summary' },
      workNote: 'Checked the logs.',
      reason: 'Summary is out of date.',
      createdBy: 'user-1',
    });
  });

  it('rejects a thread that is not an incident chat', async () => {
    mockGetThread.mockResolvedValue(thread({ incidentId: undefined }));

    await expect(proposeServiceNowUpdate({ threadId: THREAD_ID, workNote: 'Note' }))
      .rejects.toMatchObject({ status: 404 });
    expect(dbState.inserts).toHaveLength(0);
  });

  it.each(['work_notes', 'comments', 'Bad-Name', 'state;drop'])('rejects field name %s', async (name) => {
    await expect(proposeServiceNowUpdate({ threadId: THREAD_ID, fields: { [name]: 'x' } }))
      .rejects.toBeInstanceOf(IncidentProposalError);
    expect(dbState.inserts).toHaveLength(0);
  });

  it('rejects a proposal with no field change and no work note', async () => {
    await expect(proposeServiceNowUpdate({ threadId: THREAD_ID, fields: {}, workNote: '   ' }))
      .rejects.toMatchObject({ status: 400 });
    expect(dbState.inserts).toHaveLength(0);
  });
});

describe('listIncidentProposals', () => {
  it('returns pending and failed proposals and hides applied and discarded ones', async () => {
    dbState.rows = [
      row({ id: 'a', status: 'pending' }),
      row({ id: 'b', status: 'applied' }),
      row({ id: 'c', status: 'failed', error: 'boom' }),
      row({ id: 'd', status: 'discarded' }),
    ];

    const proposals = await listIncidentProposals(THREAD_ID, 'user-1', 'Maxim');

    expect(proposals.map((proposal) => proposal.id)).toEqual(['a', 'c']);
    expect(proposals[1]).toMatchObject({ status: 'failed', error: 'boom' });
  });

  it('rejects a thread owned by another user', async () => {
    await expect(listIncidentProposals(THREAD_ID, 'user-2', 'Maxim'))
      .rejects.toMatchObject({ status: 404 });
  });

  it('rejects a thread from another project', async () => {
    await expect(listIncidentProposals(THREAD_ID, 'user-1', 'Other'))
      .rejects.toMatchObject({ status: 404 });
  });
});

describe('confirmIncidentProposal', () => {
  it('writes the fields and work note to ServiceNow and marks the proposal applied', async () => {
    dbState.rows = [row()];
    mockUpdate.mockResolvedValue({ fields: {} });

    const proposal = await confirmIncidentProposal({
      threadId: THREAD_ID,
      proposalId: PROPOSAL_ID,
      userId: 'user-1',
      project: 'Maxim',
      actorName: 'Lan Le',
    });

    expect(mockUpdate).toHaveBeenCalledWith(
      'Maxim',
      INCIDENT_ID,
      { fields: { short_description: 'New summary' }, workNotes: 'Checked the logs.' },
      'Lan Le',
    );
    expect(proposal).toMatchObject({ status: 'applied' });
    expect(dbState.updates[0]).toMatchObject({ status: 'applied', decidedBy: 'user-1' });
  });

  it('leaves out the work note when the proposal has none', async () => {
    dbState.rows = [row({ workNote: null })];
    mockUpdate.mockResolvedValue({ fields: {} });

    await confirmIncidentProposal({
      threadId: THREAD_ID,
      proposalId: PROPOSAL_ID,
      userId: 'user-1',
      project: 'Maxim',
      actorName: 'Lan Le',
    });

    expect(mockUpdate.mock.calls[0][2]).toEqual({ fields: { short_description: 'New summary' } });
  });

  it('saves the error and marks the proposal failed when ServiceNow rejects the change', async () => {
    dbState.rows = [row()];
    mockUpdate.mockRejectedValue(new Error('Field "state" is read-only in ServiceNow'));

    const proposal = await confirmIncidentProposal({
      threadId: THREAD_ID,
      proposalId: PROPOSAL_ID,
      userId: 'user-1',
      project: 'Maxim',
      actorName: 'Lan Le',
    });

    expect(proposal).toMatchObject({ status: 'failed', error: 'Field "state" is read-only in ServiceNow' });
    expect(dbState.updates[0]).toMatchObject({ status: 'failed' });
  });

  it('fails the proposal when the incident no longer exists', async () => {
    dbState.rows = [row()];
    mockUpdate.mockResolvedValue(null);

    const proposal = await confirmIncidentProposal({
      threadId: THREAD_ID,
      proposalId: PROPOSAL_ID,
      userId: 'user-1',
      project: 'Maxim',
      actorName: 'Lan Le',
    });

    expect(proposal).toMatchObject({ status: 'failed', error: 'The incident was not found' });
  });

  it('refuses to apply a proposal that was already decided', async () => {
    dbState.rows = [row({ status: 'applied' })];

    await expect(confirmIncidentProposal({
      threadId: THREAD_ID,
      proposalId: PROPOSAL_ID,
      userId: 'user-1',
      project: 'Maxim',
      actorName: 'Lan Le',
    })).rejects.toMatchObject({ status: 409 });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('refuses to apply another user\'s proposal', async () => {
    dbState.rows = [row()];

    await expect(confirmIncidentProposal({
      threadId: THREAD_ID,
      proposalId: PROPOSAL_ID,
      userId: 'user-2',
      project: 'Maxim',
      actorName: 'Other',
    })).rejects.toMatchObject({ status: 404 });
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});

describe('discardIncidentProposal', () => {
  it('marks a pending proposal discarded without touching ServiceNow', async () => {
    dbState.rows = [row()];

    const proposal = await discardIncidentProposal({
      threadId: THREAD_ID,
      proposalId: PROPOSAL_ID,
      userId: 'user-1',
      project: 'Maxim',
    });

    expect(proposal).toMatchObject({ status: 'discarded' });
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});
