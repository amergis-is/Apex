import type { DesktopUser, OrgProject, OrgRepo } from '../../../shared/onboarding';
import type { OrgDirectory } from './types';

const DEMO_PROJECTS: OrgProject[] = [
  { id: 'demo-apex', name: 'Apex', description: 'Internal product-building platform' },
  { id: 'demo-maxview', name: 'MaxView', description: 'Staffing operations platform' },
];

const DEMO_REPOS: OrgRepo[] = [
  { id: 'demo-apex-app', name: 'ai-pilot', projectId: 'demo-apex', defaultBranch: 'main' },
  { id: 'demo-apex-docs', name: 'apex-docs', projectId: 'demo-apex', defaultBranch: 'main' },
  { id: 'demo-maxview-web', name: 'MaxView', projectId: 'demo-maxview', defaultBranch: 'main' },
  { id: 'demo-maxview-api', name: 'MaxView.Api', projectId: 'demo-maxview', defaultBranch: 'main' },
];

export class DemoOrgDirectory implements OrgDirectory {
  async listMyProjects(_user: DesktopUser): Promise<OrgProject[]> {
    return DEMO_PROJECTS.map((project) => ({ ...project }));
  }

  async listRepos(project: OrgProject): Promise<OrgRepo[]> {
    return DEMO_REPOS.filter((repo) => repo.projectId === project.id).map((repo) => ({ ...repo }));
  }

  async close(): Promise<void> {}
}
