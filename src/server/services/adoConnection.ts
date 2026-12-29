/**
 * The Azure DevOps SDK client.
 *
 * Server-credential clients are cached by `(organizationUrl, socketTimeout)` and replaced only when
 * the underlying credential changes (for example, hourly Entra token refresh). Caching preserves
 * `VsoClient`'s resource-location cache and avoids an extra `OPTIONS /_apis` round-trip on every
 * SDK call. Per-user OBO bearer tokens are never placed in the module cache to avoid unbounded
 * memory growth across rotating user tokens; `AzureDevOpsService` caches them per instance instead.
 */
import * as azdev from 'azure-devops-node-api';
import { adoCredential, type AdoCredential } from './adoAuthProvider';

export interface AdoConnectionOptions {
  socketTimeout?: number;
  /** A per-user bearer token (the logged-in Entra user). When set, it replaces the server credential. */
  bearerToken?: string;
}

interface CachedServerClient {
  credentialKey: string;
  client: azdev.WebApi;
}

const serverClientCache = new Map<string, CachedServerClient>();

/** Test seam: drop all cached Azure DevOps WebApi clients. */
export function resetAdoConnectionCache(): void {
  serverClientCache.clear();
}

function credentialCacheKey(credential: AdoCredential): string {
  return credential.kind === 'pat'
    ? `pat:${credential.pat}`
    : `bearer:${credential.token}`;
}

function buildWebApi(
  organizationUrl: string,
  credential: AdoCredential,
  socketTimeout?: number,
): azdev.WebApi {
  const authHandler =
    credential.kind === 'pat'
      ? azdev.getPersonalAccessTokenHandler(credential.pat)
      : azdev.getBearerHandler(credential.token);
  return new azdev.WebApi(organizationUrl, authHandler, { socketTimeout });
}

export async function adoConnection(
  organizationUrl: string,
  options: AdoConnectionOptions = {}
): Promise<azdev.WebApi> {
  if (options.bearerToken) {
    return buildWebApi(
      organizationUrl,
      { kind: 'bearer', token: options.bearerToken },
      options.socketTimeout,
    );
  }

  const credential = await adoCredential();
  const cacheKey = `${organizationUrl}\0${options.socketTimeout ?? ''}`;
  const credKey = credentialCacheKey(credential);
  const cached = serverClientCache.get(cacheKey);
  if (cached && cached.credentialKey === credKey) {
    return cached.client;
  }

  const client = buildWebApi(organizationUrl, credential, options.socketTimeout);
  serverClientCache.set(cacheKey, { credentialKey: credKey, client });
  return client;
}
