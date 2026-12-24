import fs from 'node:fs';
import path from 'node:path';
import type {
  DesktopUser,
  OrgProject,
  OrgRepo,
  OrgTeam,
  RepoCloneRecord,
} from '../../../shared/onboarding';

export interface PersistedOnboarding {
  user: DesktopUser | null;
  team: OrgTeam | null;
  repos: OrgRepo[];
  clones: RepoCloneRecord[];
  /** User-picked parent folder. Null means use the default (`~/ApexRepos`). */
  cloneParentDir: string | null;
  /** Platform admin signed in. Workspace setup stays skipped until cleared. */
  skippedForAdmin: boolean;
}

export interface OnboardingStore {
  load(): PersistedOnboarding;
  save(value: PersistedOnboarding): void;
}

export const EMPTY_ONBOARDING: PersistedOnboarding = {
  user: null,
  team: null,
  repos: [],
  clones: [],
  cloneParentDir: null,
  skippedForAdmin: false,
};

export class MemoryOnboardingStore implements OnboardingStore {
  private value: PersistedOnboarding = { ...EMPTY_ONBOARDING };
  load(): PersistedOnboarding {
    return this.value;
  }
  save(value: PersistedOnboarding): void {
    this.value = value;
  }
}

/** Remembers the user's choices so the app does not ask again on the next launch. */
export class FileOnboardingStore implements OnboardingStore {
  constructor(private readonly filePath: string) {}

  load(): PersistedOnboarding {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedOnboarding> & {
        project?: OrgProject | null;
      };
      return {
        user: parsed.user ?? null,
        team: parsed.team ?? legacyTeamFromProject(parsed.project),
        repos: Array.isArray(parsed.repos) ? parsed.repos : [],
        clones: Array.isArray(parsed.clones) ? parsed.clones : [],
        cloneParentDir:
          typeof parsed.cloneParentDir === 'string' && parsed.cloneParentDir.trim()
            ? parsed.cloneParentDir
            : null,
        skippedForAdmin: parsed.skippedForAdmin === true,
      };
    } catch {
      return { ...EMPTY_ONBOARDING }; // Missing or corrupt file: start onboarding again.
    }
  }

  save(value: PersistedOnboarding): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(value, null, 2), 'utf8');
  }
}

/** Old saved files held a project. Treat that project as the picked team. */
function legacyTeamFromProject(project: OrgProject | null | undefined): OrgTeam | null {
  if (!project) return null;
  return {
    id: `legacy-${project.id}`,
    name: project.name,
    projectId: project.id,
    projectName: project.name,
    description: project.description,
  };
}
