const mockGetToken = jest.fn();
const mockManagedIdentity = jest.fn();
const mockClientSecret = jest.fn();

jest.mock('@azure/identity', () => ({
  ManagedIdentityCredential: jest
    .fn()
    .mockImplementation((options?: unknown) => {
      mockManagedIdentity(options);
      return { getToken: mockGetToken };
    }),
  ClientSecretCredential: jest.fn().mockImplementation((...args: unknown[]) => {
    mockClientSecret(...args);
    return { getToken: mockGetToken };
  }),
}));

import {
  adoAuthMode,
  adoAuthorizationHeader,
  adoAuthorizationHeaderIfConfigured,
  adoCredential,
  adoCredentialIfConfigured,
  AdoAuthConfigError,
  resetAdoAuthCache,
} from '../services/adoAuthProvider';

const HOUR_MS = 60 * 60 * 1000;

describe('adoAuthMode', () => {
  it('defaults to pat when unset or blank', () => {
    expect(adoAuthMode({})).toBe('pat');
    expect(adoAuthMode({ ADO_AUTH_MODE: '   ' })).toBe('pat');
  });

  it('accepts the three modes case-insensitively', () => {
    expect(adoAuthMode({ ADO_AUTH_MODE: 'Managed_Identity' })).toBe(
      'managed_identity'
    );
    expect(adoAuthMode({ ADO_AUTH_MODE: 'service_principal' })).toBe(
      'service_principal'
    );
    expect(adoAuthMode({ ADO_AUTH_MODE: 'pat' })).toBe('pat');
  });

  it('rejects an unknown mode rather than falling back to pat', () => {
    expect(() => adoAuthMode({ ADO_AUTH_MODE: 'oauth' })).toThrow(
      AdoAuthConfigError
    );
  });
});

describe('adoAuthorizationHeader in pat mode', () => {
  beforeEach(() => {
    resetAdoAuthCache();
    jest.clearAllMocks();
  });

  it('sends the PAT as Basic auth, unchanged from before the provider existed', async () => {
    const header = await adoAuthorizationHeader({ ADO_PAT: 'secret' });
    expect(header).toBe(`Basic ${Buffer.from(':secret').toString('base64')}`);
    expect(mockGetToken).not.toHaveBeenCalled();
  });

  it('throws instead of sending an empty credential when ADO_PAT is missing', async () => {
    await expect(adoAuthorizationHeader({})).rejects.toThrow(
      AdoAuthConfigError
    );
  });
});

describe('adoAuthorizationHeader in managed_identity mode', () => {
  beforeEach(() => {
    resetAdoAuthCache();
    jest.clearAllMocks();
  });

  it('sends a Bearer token for the Azure DevOps resource', async () => {
    mockGetToken.mockResolvedValue({
      token: 'entra-token',
      expiresOnTimestamp: Date.now() + HOUR_MS,
    });
    const header = await adoAuthorizationHeader({
      ADO_AUTH_MODE: 'managed_identity',
    });
    expect(header).toBe('Bearer entra-token');
    expect(mockGetToken).toHaveBeenCalledWith(
      '499b84ac-1321-427f-aa17-267ca6975798/.default'
    );
  });

  it('uses the system-assigned identity when no client id is set', async () => {
    mockGetToken.mockResolvedValue({
      token: 't',
      expiresOnTimestamp: Date.now() + HOUR_MS,
    });
    await adoAuthorizationHeader({ ADO_AUTH_MODE: 'managed_identity' });
    expect(mockManagedIdentity).toHaveBeenCalledWith(undefined);
  });

  it('uses the user-assigned identity when ADO_MANAGED_IDENTITY_CLIENT_ID is set', async () => {
    mockGetToken.mockResolvedValue({
      token: 't',
      expiresOnTimestamp: Date.now() + HOUR_MS,
    });
    await adoAuthorizationHeader({
      ADO_AUTH_MODE: 'managed_identity',
      ADO_MANAGED_IDENTITY_CLIENT_ID: 'client-guid',
    });
    expect(mockManagedIdentity).toHaveBeenCalledWith({
      clientId: 'client-guid',
    });
  });

  it('reuses a cached token until it is within five minutes of expiry', async () => {
    mockGetToken.mockResolvedValue({
      token: 'first',
      expiresOnTimestamp: Date.now() + HOUR_MS,
    });
    const env = { ADO_AUTH_MODE: 'managed_identity' };
    await adoAuthorizationHeader(env);
    await adoAuthorizationHeader(env);
    expect(mockGetToken).toHaveBeenCalledTimes(1);
  });

  it('fetches a new token once the cached one is inside the refresh window', async () => {
    const env = { ADO_AUTH_MODE: 'managed_identity' };
    mockGetToken.mockResolvedValueOnce({
      token: 'nearly-expired',
      expiresOnTimestamp: Date.now() + 60_000,
    });
    mockGetToken.mockResolvedValueOnce({
      token: 'fresh',
      expiresOnTimestamp: Date.now() + HOUR_MS,
    });
    expect(await adoAuthorizationHeader(env)).toBe('Bearer nearly-expired');
    expect(await adoAuthorizationHeader(env)).toBe('Bearer fresh');
    expect(mockGetToken).toHaveBeenCalledTimes(2);
  });

  it('fetches a fresh token when forceRefresh is true even if the cached token is still valid', async () => {
    const env = { ADO_AUTH_MODE: 'managed_identity' };
    mockGetToken.mockResolvedValueOnce({
      token: 'cached-token',
      expiresOnTimestamp: Date.now() + HOUR_MS,
    });
    mockGetToken.mockResolvedValueOnce({
      token: 'forced-fresh-token',
      expiresOnTimestamp: Date.now() + HOUR_MS,
    });
    expect(await adoCredential(env)).toEqual({ kind: 'bearer', token: 'cached-token' });
    expect(await adoCredential(env, { forceRefresh: true })).toEqual({
      kind: 'bearer',
      token: 'forced-fresh-token',
    });
    expect(mockGetToken).toHaveBeenCalledTimes(2);
  });

  it('shares one token request between concurrent callers', async () => {
    mockGetToken.mockResolvedValue({
      token: 'shared',
      expiresOnTimestamp: Date.now() + HOUR_MS,
    });
    const env = { ADO_AUTH_MODE: 'managed_identity' };
    const headers = await Promise.all([
      adoAuthorizationHeader(env),
      adoAuthorizationHeader(env),
    ]);
    expect(headers).toEqual(['Bearer shared', 'Bearer shared']);
    expect(mockGetToken).toHaveBeenCalledTimes(1);
  });

  it('does not cache a failed token request', async () => {
    mockGetToken.mockRejectedValueOnce(new Error('IMDS unreachable'));
    mockGetToken.mockResolvedValueOnce({
      token: 'recovered',
      expiresOnTimestamp: Date.now() + HOUR_MS,
    });
    const env = { ADO_AUTH_MODE: 'managed_identity' };
    await expect(adoAuthorizationHeader(env)).rejects.toThrow(
      'IMDS unreachable'
    );
    expect(await adoAuthorizationHeader(env)).toBe('Bearer recovered');
  });
});

describe('adoAuthorizationHeader in service_principal mode', () => {
  beforeEach(() => {
    resetAdoAuthCache();
    jest.clearAllMocks();
  });

  it('builds a client-secret credential from the AZURE_* variables', async () => {
    mockGetToken.mockResolvedValue({
      token: 'sp-token',
      expiresOnTimestamp: Date.now() + HOUR_MS,
    });
    const header = await adoAuthorizationHeader({
      ADO_AUTH_MODE: 'service_principal',
      AZURE_TENANT_ID: 'tenant',
      AZURE_CLIENT_ID: 'client',
      AZURE_CLIENT_SECRET: 'secret',
    });
    expect(header).toBe('Bearer sp-token');
    expect(mockClientSecret).toHaveBeenCalledWith('tenant', 'client', 'secret');
  });

  it('names the missing variables when any of the three is absent', async () => {
    await expect(
      adoAuthorizationHeader({
        ADO_AUTH_MODE: 'service_principal',
        AZURE_TENANT_ID: 'tenant',
      })
    ).rejects.toThrow('AZURE_CLIENT_SECRET');
  });
});

describe('adoCredential and the IfConfigured variants', () => {
  beforeEach(() => {
    resetAdoAuthCache();
    jest.clearAllMocks();
  });

  it('returns the PAT credential in pat mode', async () => {
    await expect(adoCredential({ ADO_PAT: 'secret' })).resolves.toEqual({ kind: 'pat', pat: 'secret' });
  });

  it('returns a bearer credential in managed-identity mode', async () => {
    mockGetToken.mockResolvedValue({ token: 'mi-token', expiresOnTimestamp: Date.now() + HOUR_MS });
    await expect(adoCredential({ ADO_AUTH_MODE: 'managed_identity' })).resolves.toEqual({
      kind: 'bearer',
      token: 'mi-token',
    });
  });

  it('returns null from the IfConfigured variants when no PAT is set in pat mode', async () => {
    await expect(adoCredentialIfConfigured({})).resolves.toBeNull();
    await expect(adoAuthorizationHeaderIfConfigured({})).resolves.toBeNull();
    expect(mockGetToken).not.toHaveBeenCalled();
  });

  it('returns the header from the IfConfigured variant when a PAT is set', async () => {
    await expect(adoAuthorizationHeaderIfConfigured({ ADO_PAT: 'secret' })).resolves.toBe(
      `Basic ${Buffer.from(':secret').toString('base64')}`
    );
  });

  it('still throws from the IfConfigured variants when a token request fails', async () => {
    mockGetToken.mockRejectedValue(new Error('Entra unreachable'));
    await expect(
      adoAuthorizationHeaderIfConfigured({ ADO_AUTH_MODE: 'managed_identity' })
    ).rejects.toThrow('Entra unreachable');
  });
});