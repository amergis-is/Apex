import type { DesktopUser, OrgProject, OrgRepo, OrgTeam } from '../../../shared/onboarding';
import type { OrgDirectory } from './types';

const DEMO_TEAMS: OrgTeam[] = [
  {
    id: 'demo-apex-platform',
    name: 'Platform Team',
    projectId: 'demo-apex',
    projectName: 'Apex',
    description: 'Internal product-building platform',
  },
  {
    id: 'demo-maxview-support',
    name: 'MaxView Support',
    projectId: 'demo-maxview',
    projectName: 'MaxView',
    description: 'Staffing operations platform',
  },
];

const DEMO_REPOS: OrgRepo[] = [
  { id: 'demo-apex-app', name: 'ai-pilot', projectId: 'demo-apex', defaultBranch: 'main' },
  { id: 'demo-apex-docs', name: 'apex-docs', projectId: 'demo-apex', defaultBranch: 'main' },
  { id: 'demo-maxview-web', name: 'MaxView', projectId: 'demo-maxview', defaultBranch: 'main' },
  { id: 'demo-maxview-api', name: 'MaxView.Api', projectId: 'demo-maxview', defaultBranch: 'main' },
];

export class DemoOrgDirectory implements OrgDirectory {
  async listMyTeams(_user: DesktopUser): Promise<OrgTeam[]> {
    return DEMO_TEAMS.map((team) => ({ ...team }));
  }

  async listRepos(project: OrgProject): Promise<OrgRepo[]> {
    return DEMO_REPOS.filter((repo) => repo.projectId === project.id).map((repo) => ({ ...repo }));
  }

  async close(): Promise<void> {}
}
