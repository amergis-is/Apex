import type { OrgRepo, OrgTeam, TeamJoinStatus } from '../../../shared/onboarding';
import type { ApexApi } from '../apexApi';
import type { OrgDirectory, OrgSnapshot } from './types';

const JOIN_STATUSES: readonly TeamJoinStatus[] = ['none', 'pending', 'approved', 'rejected'];

/** Reads teams from the Apex server. A Super Admin maps teams to repositories there. */
export class ApexOrgDirectory implements OrgDirectory {
  constructor(private readonly api: Pick<ApexApi, 'requestTeams'>) {}

  async load(): Promise<OrgSnapshot> {
    return parseSnapshot(await this.api.requestTeams('GET', '/mine'));
  }

  async requestToJoin(teamIds: string[]): Promise<OrgSnapshot> {
    return parseSnapshot(await this.api.requestTeams('POST', '/join', { teamIds }));
  }

  async cancelRequest(teamId: string): Promise<OrgSnapshot> {
    return parseSnapshot(
      await this.api.requestTeams('DELETE', `/join/${encodeURIComponent(teamId)}`),
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function parseSnapshot(body: unknown): OrgSnapshot {
  if (!isRecord(body) || !isRecord(body.user) || !text(body.user.id) || !Array.isArray(body.teams)) {
    throw new Error('Apex sent an answer that this app cannot read. Update Apex Desktop.');
  }
  return {
    user: {
      id: text(body.user.id),
      displayName: text(body.user.displayName),
      email: text(body.user.email),
      orgName: 'Amergis',
      authMode: 'sso',
    },
    isPlatformAdmin: body.isSuperAdmin === true,
    teams: body.teams.filter(isRecord).map(parseTeam),
  };
}

function parseTeam(team: Record<string, unknown>): OrgTeam {
  const status = JOIN_STATUSES.find((candidate) => candidate === team.status) ?? 'none';
  const repositories = Array.isArray(team.repositories) ? team.repositories : [];
  return {
    id: text(team.id),
    name: text(team.name),
    description: text(team.description),
    status,
    repositoryNames: Array.isArray(team.repositoryNames) ? team.repositoryNames.map(text) : [],
    repos: repositories.filter(isRecord).map(
      (repo): OrgRepo => ({
        id: text(repo.id),
        name: text(repo.name),
        projectName: text(repo.projectName),
        remoteUrl: text(repo.remoteUrl),
      }),
    ),
    rules: text(team.rules),
  };
}
