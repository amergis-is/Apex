import type { OrgRepo, OrgTeam } from '../../../shared/onboarding';
import type { OrgDirectory, OrgSnapshot } from './types';

/** A demo request is approved after this time, so the waiting screen is visible. */
export const DEMO_APPROVAL_MS = 8_000;

function demoRepo(id: string, name: string, projectName: string): OrgRepo {
  return { id, name, projectName, defaultBranch: 'main' };
}

const DEMO_TEAMS: Array<{
  id: string;
  name: string;
  description: string;
  repos: OrgRepo[];
  rules: string;
}> = [
  {
    id: 'demo-apex-platform',
    name: 'Platform Team',
    description: 'For people who plan, build, and document Apex.',
    repos: [
      demoRepo('demo-apex-app', 'ai-pilot', 'Apex'),
      demoRepo('demo-apex-docs', 'apex-docs', 'Apex'),
    ],
    rules: 'Explain each change in plain language.',
  },
  {
    id: 'demo-maxview-support',
    name: 'MaxView Support',
    description: 'For people who help MaxView users and look into issues.',
    repos: [
      demoRepo('demo-maxview-web', 'MaxView', 'MaxView'),
      demoRepo('demo-maxview-api', 'MaxView.Api', 'MaxView'),
    ],
    rules: '',
  },
];

/** Sample teams with no server. Requests live in memory and approve themselves. */
export class DemoOrgDirectory implements OrgDirectory {
  private readonly requestedAt = new Map<string, number>();

  constructor(
    private readonly approvalMs = DEMO_APPROVAL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /** Forgets all requests, so "Run setup again" shows every screen again. */
  reset(): void {
    this.requestedAt.clear();
  }

  async load(): Promise<OrgSnapshot> {
    return {
      user: {
        id: 'demo-user',
        displayName: 'Demo User',
        email: 'demo.user@amergis.com',
        orgName: 'Amergis',
        authMode: 'demo',
      },
      isPlatformAdmin: false,
      teams: DEMO_TEAMS.map((team): OrgTeam => {
        const requested = this.requestedAt.get(team.id);
        const approved = requested !== undefined && this.now() - requested >= this.approvalMs;
        return {
          id: team.id,
          name: team.name,
          description: team.description,
          status: approved ? 'approved' : requested === undefined ? 'none' : 'pending',
          repositoryNames: team.repos.map((repo) => repo.name),
          repos: approved ? team.repos.map((repo) => ({ ...repo })) : [],
          rules: approved ? team.rules : '',
        };
      }),
    };
  }

  async requestToJoin(teamIds: string[]): Promise<OrgSnapshot> {
    for (const id of teamIds) {
      if (!this.requestedAt.has(id)) this.requestedAt.set(id, this.now());
    }
    return this.load();
  }

  async cancelRequest(teamId: string): Promise<OrgSnapshot> {
    this.requestedAt.delete(teamId);
    return this.load();
  }
}
