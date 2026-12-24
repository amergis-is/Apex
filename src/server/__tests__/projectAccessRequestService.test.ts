jest.mock('../db/drizzle', () => ({
  db: {
    select: jest.fn(),
    insert: jest.fn(),
    transaction: jest.fn(),
  },
}));

jest.mock('../services/userProjectAssignmentService', () => ({
  getAssignmentsForUser: jest.fn(),
}));

jest.mock('../services/projectCatalogService', () => ({
  listProjectCatalog: jest.fn(),
}));

jest.mock('../services/notificationService', () => ({
  createNotification: jest.fn().mockResolvedValue({ id: 'notif-1' }),
}));

import {
  AccessRequestValidationError,
  approveProjectAccessRequest,
  createFreeTextAccessRequest,
  createProjectAccessRequests,
  listPlatformAdminAccessRequests,
  listRequestableProjectsForUser,
  rejectProjectAccessRequest,
} from '../services/projectAccessRequestService';
import { getAssignmentsForUser } from '../services/userProjectAssignmentService';
import { listProjectCatalog } from '../services/projectCatalogService';
import { createNotification } from '../services/notificationService';

const { db: mockDb } = jest.requireMock('../db/drizzle') as { db: any };
const mockGetAssignmentsForUser = getAssignmentsForUser as jest.Mock;
const mockListProjectCatalog = listProjectCatalog as jest.Mock;
const mockCreateNotification = createNotification as jest.Mock;

const pendingRequestRow = {
  id: 'request-1',
  userId: 'user-1',
  project: 'MaxView',
  status: 'pending',
  requestedAt: '2026-06-12T12:00:00Z',
  reviewedBy: null,
  reviewedAt: null,
  reviewNote: null,
  displayName: 'Ada Lovelace',
  email: 'ada@example.com',
};

function mockSelectWhere(rows: unknown[]) {
  const whereMock = jest.fn().mockResolvedValue(rows);
  const fromMock = jest.fn().mockReturnValue({ where: whereMock });
  mockDb.select.mockReturnValue({ from: fromMock });
  return { whereMock };
}

function mockInsertReturning(rows: unknown[]) {
  const returningMock = jest.fn().mockResolvedValue(rows);
  const onConflictDoNothingMock = jest.fn().mockReturnValue({ returning: returningMock });
  const valuesMock = jest.fn().mockReturnValue({ onConflictDoNothing: onConflictDoNothingMock });
  mockDb.insert.mockReturnValue({ values: valuesMock });
  return { valuesMock, onConflictDoNothingMock };
}

function createTx(requestRow = pendingRequestRow) {
  const selectWhere = jest.fn().mockResolvedValue(requestRow ? [requestRow] : []);
  const innerJoin = jest.fn().mockReturnValue({ where: selectWhere });
  const from = jest.fn().mockReturnValue({ innerJoin });
  const assignmentUpsert = jest.fn().mockResolvedValue(undefined);
  const insertValues = jest.fn().mockReturnValue({ onConflictDoUpdate: assignmentUpsert });
  const updateWhere = jest.fn().mockResolvedValue(undefined);
  const updateSet = jest.fn().mockReturnValue({ where: updateWhere });
  const tx = {
    select: jest.fn().mockReturnValue({ from }),
    insert: jest.fn().mockReturnValue({ values: insertValues }),
    update: jest.fn().mockReturnValue({ set: updateSet }),
  };
  mockDb.transaction.mockImplementation(async (fn: any) => fn(tx));
  return { tx, insertValues, assignmentUpsert, updateSet };
}

describe('projectAccessRequestService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('creates requests for multiple unassigned projects and ignores duplicates in the payload', async () => {
    mockListProjectCatalog.mockResolvedValue([
      { id: '1', name: 'MaxView', description: '' },
      { id: '2', name: 'MatterWorx', description: '' },
      { id: '3', name: 'Existing', description: '' },
    ]);
    mockGetAssignmentsForUser.mockResolvedValue(['Existing']);
    mockDb.select
      .mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue([]),
        }),
      })
      .mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue([{ displayName: 'Ada Lovelace', email: 'ada@example.com' }]),
        }),
      })
      .mockReturnValueOnce({
        from: jest.fn().mockResolvedValue([
          { oid: 'admin-1', email: 'ryamiller@amergis.com' },
        ]),
      });
    mockInsertReturning([
      { ...pendingRequestRow, id: 'request-1', project: 'MaxView' },
      { ...pendingRequestRow, id: 'request-2', project: 'MatterWorx' },
    ]);

    const result = await createProjectAccessRequests('user-1', ['MaxView', 'maxview', 'MatterWorx', 'Existing']);

    expect(result.map((request) => request.project)).toEqual(['MaxView', 'MatterWorx']);
    expect(mockDb.insert).toHaveBeenCalledTimes(1);
    expect(mockCreateNotification).toHaveBeenCalledWith(
      'admin-1',
      expect.objectContaining({
        type: 'user-action',
        title: 'New project access request',
        link: '/platform-admin',
      }),
    );
  });

  it('does not create duplicate pending requests', async () => {
    mockListProjectCatalog.mockResolvedValue([{ id: '1', name: 'MaxView', description: '' }]);
    mockGetAssignmentsForUser.mockResolvedValue([]);
    mockSelectWhere([{ project: 'MaxView' }]);

    const result = await createProjectAccessRequests('user-1', ['maxview']);

    expect(result).toEqual([]);
    expect(mockDb.insert).not.toHaveBeenCalled();
  });

  it('filters requestable projects by existing assignments and pending requests', async () => {
    mockListProjectCatalog.mockResolvedValue([
      { id: '1', name: 'MaxView', description: '' },
      { id: '2', name: 'MatterWorx', description: '' },
      { id: '3', name: 'Apex', description: '' },
    ]);
    mockGetAssignmentsForUser.mockResolvedValue(['MatterWorx']);
    const orderByMock = jest.fn().mockResolvedValue([{ ...pendingRequestRow, project: 'Apex' }]);
    const whereMock = jest.fn().mockReturnValue({ orderBy: orderByMock });
    const fromMock = jest.fn().mockReturnValue({ where: whereMock });
    mockDb.select.mockReturnValue({ from: fromMock });

    const result = await listRequestableProjectsForUser('user-1');

    expect(result.map((project) => project.name)).toEqual(['MaxView']);
  });

  it('approves a pending request and creates a project assignment', async () => {
    const { tx, insertValues, assignmentUpsert, updateSet } = createTx();

    const result = await approveProjectAccessRequest('request-1', 'admin-1');

    expect(result).toMatchObject({ id: 'request-1', status: 'approved', project: 'MaxView' });
    expect(tx.insert).toHaveBeenCalledTimes(1);
    expect(insertValues).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      project: 'MaxView',
      assignedBy: 'admin-1',
    }));
    expect(assignmentUpsert).toHaveBeenCalledTimes(1);
    expect(updateSet).toHaveBeenCalledWith(expect.objectContaining({ status: 'approved', reviewedBy: 'admin-1' }));
  });

  it('rejects a pending request without creating a project assignment', async () => {
    const { tx, updateSet } = createTx();

    const result = await rejectProjectAccessRequest('request-1', 'admin-1');

    expect(result).toMatchObject({ id: 'request-1', status: 'rejected', project: 'MaxView' });
    expect(tx.insert).not.toHaveBeenCalled();
    expect(updateSet).toHaveBeenCalledWith(expect.objectContaining({ status: 'rejected', reviewedBy: 'admin-1' }));
  });

  it('ignores pending free-text rows (null project) in listRequestableProjectsForUser (VT-05)', async () => {
    mockListProjectCatalog.mockResolvedValue([
      { id: '1', name: 'MaxView', description: '' },
      { id: '2', name: 'Apex', description: '' },
    ]);
    mockGetAssignmentsForUser.mockResolvedValue([]);
    const orderByMock = jest.fn().mockResolvedValue([
      { ...pendingRequestRow, id: 'ft-1', project: null },
    ]);
    const whereMock = jest.fn().mockReturnValue({ orderBy: orderByMock });
    const fromMock = jest.fn().mockReturnValue({ where: whereMock });
    mockDb.select.mockReturnValue({ from: fromMock });

    const result = await listRequestableProjectsForUser('user-1');

    expect(result.map((project) => project.name)).toEqual(['MaxView', 'Apex']);
  });

  it('ignores pending free-text rows when creating legacy project requests (VT-06)', async () => {
    mockListProjectCatalog.mockResolvedValue([{ id: '1', name: 'MaxView', description: '' }]);
    mockGetAssignmentsForUser.mockResolvedValue([]);
    mockDb.select
      .mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue([{ project: null }]),
        }),
      })
      .mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue([{ displayName: 'Ada Lovelace', email: 'ada@example.com' }]),
        }),
      })
      .mockReturnValueOnce({
        from: jest.fn().mockResolvedValue([]),
      });
    mockInsertReturning([{ ...pendingRequestRow, id: 'request-1', project: 'MaxView' }]);

    const result = await createProjectAccessRequests('user-1', ['MaxView']);

    expect(result.map((request) => request.project)).toEqual(['MaxView']);
  });

  it('approves a free-text request without inserting a project assignment (VT-07)', async () => {
    const freeTextRow = {
      ...pendingRequestRow,
      id: 'ft-1',
      project: null,
      requestReason: 'Need access for Q1 planning',
    };
    const { tx, updateSet } = createTx(freeTextRow as any);

    const result = await approveProjectAccessRequest('ft-1', 'admin-1');

    expect(result).toMatchObject({
      id: 'ft-1',
      status: 'approved',
      project: null,
      reason: 'Need access for Q1 planning',
    });
    expect(tx.insert).not.toHaveBeenCalled();
    expect(updateSet).toHaveBeenCalledWith(expect.objectContaining({ status: 'approved', reviewedBy: 'admin-1' }));
  });

  it('creates a free-text request, trims text, omits reason in return, and notifies super admins (VT-09)', async () => {
    const returningMock = jest.fn().mockResolvedValue([
      { ...pendingRequestRow, id: 'ft-1', project: null },
    ]);
    const valuesMock = jest.fn().mockReturnValue({ returning: returningMock });
    mockDb.insert.mockReturnValue({ values: valuesMock });
    mockDb.select
      .mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue([{ displayName: 'Ada Lovelace', email: 'ada@example.com' }]),
        }),
      })
      .mockReturnValueOnce({
        from: jest.fn().mockResolvedValue([
          { oid: 'admin-1', email: 'ryamiller@amergis.com' },
        ]),
      });

    const result = await createFreeTextAccessRequest('user-1', '  Need access to MaxView  ');

    expect(valuesMock).toHaveBeenCalledWith({
      userId: 'user-1',
      project: null,
      requestReason: 'Need access to MaxView',
    });
    expect(result.project).toBeNull();
    expect('reason' in result).toBe(false);
    expect(mockCreateNotification).toHaveBeenCalledWith(
      'admin-1',
      expect.objectContaining({
        type: 'user-action',
        title: 'New project access request',
        body: 'Ada Lovelace sent an access request: "Need access to MaxView"',
        link: '/platform-admin',
      }),
    );
  });

  it('does not fail createFreeTextAccessRequest when notification fails (VT-10)', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const returningMock = jest.fn().mockResolvedValue([
      { ...pendingRequestRow, id: 'ft-2', project: null },
    ]);
    mockDb.insert.mockReturnValue({ values: jest.fn().mockReturnValue({ returning: returningMock }) });
    mockDb.select.mockReturnValueOnce({
      from: jest.fn().mockReturnValue({
        where: jest.fn().mockRejectedValue(new Error('db notify failure')),
      }),
    });

    const result = await createFreeTextAccessRequest('user-1', 'Need access');

    expect(result.id).toBe('ft-2');
    expect(errorSpy).toHaveBeenCalledWith(
      '[projectAccessRequest] Failed to notify super admins:',
      'db notify failure',
    );
    errorSpy.mockRestore();
  });

  it('truncates notification preview to at most 120 characters with ellipsis (VT-11)', async () => {
    const returningMock = jest.fn().mockResolvedValue([
      { ...pendingRequestRow, id: 'ft-3', project: null },
    ]);
    mockDb.insert.mockReturnValue({ values: jest.fn().mockReturnValue({ returning: returningMock }) });
    mockDb.select
      .mockReturnValueOnce({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockResolvedValue([{ displayName: 'Ada Lovelace', email: 'ada@example.com' }]),
        }),
      })
      .mockReturnValueOnce({
        from: jest.fn().mockResolvedValue([
          { oid: 'admin-1', email: 'ryamiller@amergis.com' },
        ]),
      });

    const longReason = 'x'.repeat(500);
    await createFreeTextAccessRequest('user-1', longReason);

    const notificationCall = mockCreateNotification.mock.calls[0][1];
    const match = notificationCall.body.match(/"(.+)"$/);
    expect(match).not.toBeNull();
    expect(Array.from(match[1]).length).toBe(120);
    expect(match[1].endsWith('…')).toBe(true);
    expect(notificationCall.body).not.toContain(longReason);
  });

  it('throws AccessRequestValidationError for empty, whitespace-only, or over-500 text (VT-12)', async () => {
    await expect(createFreeTextAccessRequest('user-1', '')).rejects.toThrow(AccessRequestValidationError);
    await expect(createFreeTextAccessRequest('user-1', '   ')).rejects.toThrow(AccessRequestValidationError);
    await expect(createFreeTextAccessRequest('user-1', 'a'.repeat(501))).rejects.toThrow(AccessRequestValidationError);
    expect(mockDb.insert).not.toHaveBeenCalled();
  });

  it('maps requestReason to reason in listPlatformAdminAccessRequests', async () => {
    const orderByMock = jest.fn().mockResolvedValue([
      { ...pendingRequestRow, id: 'ft-1', project: null, requestReason: 'Need access' },
      { ...pendingRequestRow, id: 'leg-1', project: 'MaxView', requestReason: null },
    ]);
    const whereMock = jest.fn().mockReturnValue({ orderBy: orderByMock });
    const innerJoinMock = jest.fn().mockReturnValue({ where: whereMock });
    const fromMock = jest.fn().mockReturnValue({ innerJoin: innerJoinMock });
    mockDb.select.mockReturnValue({ from: fromMock });

    const result = await listPlatformAdminAccessRequests('pending');

    expect(result).toEqual([
      expect.objectContaining({ id: 'ft-1', project: null, reason: 'Need access' }),
      expect.objectContaining({ id: 'leg-1', project: 'MaxView', reason: null }),
    ]);
  });

  it('PBI-006 / VT-13: returns null and inserts no assignment when approving an already-approved request', async () => {
    const tx = {
      select: jest.fn().mockReturnValue({
        from: jest.fn().mockReturnValue({
          innerJoin: jest.fn().mockReturnValue({
            where: jest.fn().mockResolvedValue([
              { ...pendingRequestRow, id: 'ft-done', project: null, requestReason: 'Done', status: 'approved' },
            ]),
          }),
        }),
      }),
      insert: jest.fn(),
      update: jest.fn(),
    };
    mockDb.transaction.mockImplementation((callback: (txArg: typeof tx) => unknown) => callback(tx));

    const result = await approveProjectAccessRequest('ft-done', 'admin-1');

    expect(result).toBeNull();
    expect(tx.insert).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
  });
});
