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

import { adoConnection, resetAdoConnectionCache } from '../services/adoConnection';

describe('adoConnection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetAdoConnectionCache();
  });

  it('builds a PAT handler from the server credential by default and caches the client', async () => {
    mockAdoCredential.mockResolvedValue({ kind: 'pat', pat: 'secret' });
    const first = await adoConnection('https://dev.azure.com/org', { socketTimeout: 30000 });
    const second = await adoConnection('https://dev.azure.com/org', { socketTimeout: 30000 });
    expect(first).toBe(second);
    expect(mockWebApi).toHaveBeenCalledTimes(1);
    expect(mockPat).toHaveBeenCalledWith('secret');
    expect(mockWebApi).toHaveBeenCalledWith(
      'https://dev.azure.com/org',
      { kind: 'pat-handler', pat: 'secret' },
      { socketTimeout: 30000 }
    );
  });

  it('rebuilds the cached server client when the bearer token rotates', async () => {
    mockAdoCredential.mockResolvedValueOnce({ kind: 'bearer', token: 'mi-token-1' });
    mockAdoCredential.mockResolvedValueOnce({ kind: 'bearer', token: 'mi-token-1' });
    mockAdoCredential.mockResolvedValueOnce({ kind: 'bearer', token: 'mi-token-2' });

    const first = await adoConnection('https://dev.azure.com/org');
    const second = await adoConnection('https://dev.azure.com/org');
    const third = await adoConnection('https://dev.azure.com/org');

    expect(first).toBe(second);
    expect(third).not.toBe(first);
    expect(mockWebApi).toHaveBeenCalledTimes(2);
    expect(mockBearer).toHaveBeenCalledWith('mi-token-1');
    expect(mockBearer).toHaveBeenCalledWith('mi-token-2');
    expect(mockPat).not.toHaveBeenCalled();
  });

  it('uses a per-user bearer token in place of the server credential without polluting the global cache', async () => {
    const first = await adoConnection('https://dev.azure.com/org', { bearerToken: 'user-token' });
    const second = await adoConnection('https://dev.azure.com/org', { bearerToken: 'user-token' });
    expect(first).not.toBe(second);
    expect(mockBearer).toHaveBeenCalledWith('user-token');
    expect(mockAdoCredential).not.toHaveBeenCalled();
  });
});