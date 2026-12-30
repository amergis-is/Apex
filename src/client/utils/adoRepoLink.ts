export interface AdoRepoLink {
  org: string;
  project: string;
  repository: string;
}

/**
 * Reads an Azure DevOps repository link, as copied from the browser or from
 * Clone. Returns null for anything else.
 */
export function parseAdoRepoLink(value: string): AdoRepoLink | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:') return null;
    const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const oldHost = url.hostname.match(/^([^.]+)\.visualstudio\.com$/i);
    if (!oldHost && url.hostname.toLowerCase() !== 'dev.azure.com') return null;
    const org = oldHost ? oldHost[1] : segments.shift();
    const git = segments.indexOf('_git');
    const project = segments[git - 1];
    const repository = segments[git + 1];
    return git > 0 && org && project && repository ? { org, project, repository } : null;
  } catch {
    return null;
  }
}
