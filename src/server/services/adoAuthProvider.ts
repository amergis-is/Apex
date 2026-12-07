/**
 * How Apex authenticates to Azure DevOps: one place that turns configuration into an
 * `Authorization` header.
 *
 * `pat` (the default) sends `ADO_PAT` as Basic auth, exactly as the callers did before. The other
 * two modes ask Entra for a token for the Azure DevOps resource and send it as a Bearer token, so
 * no PAT has to be rotated. Callers ask for a header; they never read the PAT themselves.
 */
import {
  ClientSecretCredential,
  ManagedIdentityCredential,
  type TokenCredential,
} from '@azure/identity';

export const ADO_AUTH_MODES = [
  'pat',
  'managed_identity',
  'service_principal',
] as const;
export type AdoAuthMode = (typeof ADO_AUTH_MODES)[number];

/** The Entra resource id for Azure DevOps. */
const ADO_TOKEN_SCOPE = '499b84ac-1321-427f-aa17-267ca6975798/.default';
/** A token is replaced this long before it expires, so a request never leaves with a stale one. */
const REFRESH_BEFORE_EXPIRY_MS = 5 * 60 * 1000;

export class AdoAuthConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AdoAuthConfigError';
  }
}

/** The mode the server is configured for. Unset means `pat`. An unknown value is a configuration error. */
export function adoAuthMode(env: NodeJS.ProcessEnv = process.env): AdoAuthMode {
  const raw = (env.ADO_AUTH_MODE ?? '').trim().toLowerCase();
  if (raw === '') return 'pat';
  if ((ADO_AUTH_MODES as readonly string[]).includes(raw))
    return raw as AdoAuthMode;
  throw new AdoAuthConfigError(
    `ADO_AUTH_MODE must be one of ${ADO_AUTH_MODES.join(', ')}.`
  );
}

let credential: { mode: AdoAuthMode; source: TokenCredential } | null = null;
let cachedToken: { value: string; expiresOnMs: number } | null = null;
let pendingToken: Promise<string> | null = null;

/** Test seam: forget the credential and any cached token. */
export function resetAdoAuthCache(): void {
  credential = null;
  cachedToken = null;
  pendingToken = null;
}

function credentialFor(
  mode: Exclude<AdoAuthMode, 'pat'>,
  env: NodeJS.ProcessEnv
): TokenCredential {
  if (credential?.mode === mode) return credential.source;

  let source: TokenCredential;
  if (mode === 'managed_identity') {
    const clientId = (env.ADO_MANAGED_IDENTITY_CLIENT_ID ?? '').trim();
    // Without a client id this is the system-assigned identity; with one, the user-assigned identity.
    source = clientId
      ? new ManagedIdentityCredential({ clientId })
      : new ManagedIdentityCredential();
  } else {
    const tenantId = (env.AZURE_TENANT_ID ?? '').trim();
    const clientId = (env.AZURE_CLIENT_ID ?? '').trim();
    const clientSecret = (env.AZURE_CLIENT_SECRET ?? '').trim();
    if (!tenantId || !clientId || !clientSecret) {
      throw new AdoAuthConfigError(
        'ADO_AUTH_MODE=service_principal needs AZURE_TENANT_ID, AZURE_CLIENT_ID and AZURE_CLIENT_SECRET.'
      );
    }
    source = new ClientSecretCredential(tenantId, clientId, clientSecret);
  }
  credential = { mode, source };
  return source;
}

async function fetchBearer(
  mode: Exclude<AdoAuthMode, 'pat'>,
  env: NodeJS.ProcessEnv
): Promise<string> {
  const access = await credentialFor(mode, env).getToken(ADO_TOKEN_SCOPE);
  if (!access) throw new Error('Entra returned no token for Azure DevOps.');
  cachedToken = { value: access.token, expiresOnMs: access.expiresOnTimestamp };
  return access.token;
}

async function bearerToken(
  mode: Exclude<AdoAuthMode, 'pat'>,
  env: NodeJS.ProcessEnv
): Promise<string> {
  if (
    cachedToken &&
    cachedToken.expiresOnMs - Date.now() > REFRESH_BEFORE_EXPIRY_MS
  ) {
    return cachedToken.value;
  }
  // Callers that arrive while a token is being fetched share that request. The entry is cleared
  // once the request settles, success or failure, so a failure is not cached.
  if (!pendingToken) {
    pendingToken = fetchBearer(mode, env).finally(() => {
      pendingToken = null;
    });
  }
  return pendingToken;
}

/**
 * The `Authorization` header for one Azure DevOps request. In `pat` mode a missing PAT throws here,
 * so a caller never sends an empty credential.
 */
export async function adoAuthorizationHeader(
  env: NodeJS.ProcessEnv = process.env
): Promise<string> {
  const mode = adoAuthMode(env);
  if (mode === 'pat') {
    const pat = (env.ADO_PAT ?? '').trim();
    if (!pat) {
      throw new AdoAuthConfigError(
        'Azure DevOps is not configured on this server: ADO_PAT is not set (ADO_AUTH_MODE is pat).'
      );
    }
    return `Basic ${Buffer.from(`:${pat}`).toString('base64')}`;
  }
  return `Bearer ${await bearerToken(mode, env)}`;
}
