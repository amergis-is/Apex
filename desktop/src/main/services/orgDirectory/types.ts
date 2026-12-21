import type { DesktopUser, OrgProject, OrgRepo } from '../../../shared/onboarding';

/** Source of "which projects and repos does this person belong to". */
export interface OrgDirectory {
  /** Projects where the user is a member of at least one team. */
  listMyProjects(user: DesktopUser): Promise<OrgProject[]>;
  listRepos(project: OrgProject): Promise<OrgRepo[]>;
  close(): Promise<void>;
}
