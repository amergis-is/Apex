const mockPat = jest.fn();
const mockBearer = jest.fn();
const mockWebApi = jest.fn();
const mockAdoCredential = jest.fn();

jest.mock('azure-devops-node-api', () => ({
  getPersonalAccessTokenHandler: (pat: string) => {
    mockPat(pat);
    return { kind: 'pat-handler', pat };
  },
  getBearerHandler: (token: string) => {
    mockBearer(token);
    return { kind: 'bearer-handler', token };
  },
  WebApi: jest.fn().mockImplementation((...args: unknown[]) => {
    mockWebApi(...args);
    return { api: true };
  }),
}));

jest.mock('../services/adoAuthProvider', () => ({
  adoCredential: (...args: unknown[]) => mockAdoCredential(...args),
}));

import { adoConnection } from '../services/adoConnection';

describe('adoConnection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('builds a PAT handler from the server credential by default', async () => {
    mockAdoCredential.mockResolvedValue({ kind: 'pat', pat: 'secret' });
    await adoConnection('https://dev.azure.com/org', { socketTimeout: 30000 });
    expect(mockPat).toHaveBeenCalledWith('secret');
    expect(mockWebApi).toHaveBeenCalledWith(
      'https://dev.azure.com/org',
      { kind: 'pat-handler', pat: 'secret' },
      { socketTimeout: 30000 }
    );
  });

  it('builds a bearer handler from the managed-identity credential', async () => {
    mockAdoCredential.mockResolvedValue({ kind: 'bearer', token: 'mi-token' });
    await adoConnection('https://dev.azure.com/org');
    expect(mockBearer).toHaveBeenCalledWith('mi-token');
    expect(mockPat).not.toHaveBeenCalled();
  });

  it('uses a per-user bearer token in place of the server credential', async () => {
    await adoConnection('https://dev.azure.com/org', { bearerToken: 'user-token' });
    expect(mockBearer).toHaveBeenCalledWith('user-token');
    expect(mockAdoCredential).not.toHaveBeenCalled();
  });
});