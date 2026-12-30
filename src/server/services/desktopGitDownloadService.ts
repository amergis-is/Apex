import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { Request, Response } from 'express';
import { adoAuthorizationHeaderIfConfigured } from './adoAuthProvider';
import type { RepositoryAddress } from './desktopTeamMembershipService';

/** A download request holds commit ids only, so it stays small. */
const MAX_REQUEST_BYTES = 10 * 1024 * 1024;

export class GitDownloadError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GitDownloadError';
  }
}

/**
 * Builds the Azure DevOps address from the server's own ADO_ORG. The server
 * token belongs to that organization, so it never goes to another one.
 */
export function buildUpstreamUrl(address: RepositoryAddress, adoOrgUrl: string): string {
  const base = new URL(adoOrgUrl);
  const serverOrg = base.hostname.toLowerCase().endsWith('.visualstudio.com')
    ? base.hostname.split('.')[0]
    : base.pathname.split('/').filter(Boolean)[0];
  if (serverOrg?.toLowerCase() !== address.org.toLowerCase()) {
    throw new GitDownloadError(
      502,
      `Apex is not connected to the Azure DevOps organization "${address.org}".`,
    );
  }
  return `${adoOrgUrl.replace(/\/+$/, '')}/${encodeURIComponent(address.project)}/_git/${encodeURIComponent(address.repository)}`;
}

async function readBody(req: Request): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) throw new GitDownloadError(413, 'The request is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function copyHeader(req: Request, headers: Record<string, string>, name: string): void {
  const value = req.get(name);
  if (value) headers[name] = value;
}

/** Sends one clone or fetch request to Azure DevOps and streams the answer back. */
export async function forwardGitDownload(
  req: Request,
  res: Response,
  address: RepositoryAddress,
  operation: 'info/refs' | 'git-upload-pack',
): Promise<void> {
  const adoOrgUrl = process.env.ADO_ORG?.trim();
  const authorization = await adoAuthorizationHeaderIfConfigured();
  if (!adoOrgUrl || !authorization) {
    throw new GitDownloadError(502, 'Apex is not connected to Azure DevOps.');
  }

  const isPost = operation === 'git-upload-pack';
  const repositoryUrl = buildUpstreamUrl(address, adoOrgUrl);
  const url = isPost
    ? `${repositoryUrl}/git-upload-pack`
    : `${repositoryUrl}/info/refs?service=git-upload-pack`;

  const headers: Record<string, string> = {
    Authorization: authorization,
    'User-Agent': 'git/2.0 (apex-desktop)',
  };
  for (const name of ['accept', 'content-type', 'content-encoding', 'git-protocol']) {
    copyHeader(req, headers, name);
  }

  const abort = new AbortController();
  res.on('close', () => abort.abort());
  const body = isPost ? new Uint8Array(await readBody(req)) : undefined;

  const upstream = await fetch(url, {
    method: isPost ? 'POST' : 'GET',
    headers,
    body,
    // Azure DevOps redirects to a sign-in page when it refuses the token.
    redirect: 'manual',
    signal: abort.signal,
  });
  const contentType = upstream.headers.get('content-type') ?? '';
  if (upstream.status !== 200 || !contentType.startsWith('application/x-git-')) {
    await upstream.body?.cancel();
    console.error(
      `[desktopTeams] Azure DevOps answered ${upstream.status} for ${address.project}/${address.repository}`,
    );
    throw upstream.status === 404
      ? new GitDownloadError(404, 'Azure DevOps could not find this repository.')
      : new GitDownloadError(502, 'Azure DevOps did not accept the download.');
  }

  res.status(200);
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-cache, max-age=0, must-revalidate');
  if (!upstream.body) {
    res.end();
    return;
  }
  await pipeline(Readable.fromWeb(upstream.body as NodeReadableStream<Uint8Array>), res);
}
