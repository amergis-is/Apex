/**
 * The Azure DevOps SDK client for one call. The credential is resolved here, per call, so a
 * managed-identity token is never baked into a client that outlives it.
 */
import * as azdev from 'azure-devops-node-api';
import { adoCredential } from './adoAuthProvider';

export interface AdoConnectionOptions {
  socketTimeout?: number;
  /** A per-user bearer token (the logged-in Entra user). When set, it replaces the server credential. */
  bearerToken?: string;
}

export async function adoConnection(
  organizationUrl: string,
  options: AdoConnectionOptions = {}
): Promise<azdev.WebApi> {
  const credential = options.bearerToken
    ? ({ kind: 'bearer', token: options.bearerToken } as const)
    : await adoCredential();
  const authHandler =
    credential.kind === 'pat'
      ? azdev.getPersonalAccessTokenHandler(credential.pat)
      : azdev.getBearerHandler(credential.token);
  return new azdev.WebApi(organizationUrl, authHandler, { socketTimeout: options.socketTimeout });
}
