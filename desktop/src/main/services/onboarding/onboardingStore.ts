import fs from 'node:fs';
import path from 'node:path';
import type { DesktopUser, OrgTeam, RepoCloneRecord } from '../../../shared/onboarding';

export interface PersistedOnboarding {
  user: DesktopUser | null;
  /** Teams from the last answer of the server. Used when the server is not available. */
  teams: OrgTeam[];
  clones: RepoCloneRecord[];
  /** User-picked parent folder. Null means use the default (`~/ApexRepos`). */
  cloneParentDir: string | null;
  /** Platform admin signed in. Workspace setup stays skipped until cleared. */
  skippedForAdmin: boolean;
  /** The first setup finished. Later repositories download without the setup screen. */
  setupDone: boolean;
  /** The user pressed Stop. Downloads wait until the user starts one again. */
  downloadStopped: boolean;
}

export interface OnboardingStore {
  load(): PersistedOnboarding;
  save(value: PersistedOnboarding): void;
}

export const EMPTY_ONBOARDING: PersistedOnboarding = {
  user: null,
  teams: [],
  clones: [],
  cloneParentDir: null,
  skippedForAdmin: false,
  setupDone: false,
  downloadStopped: false,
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

/** Remembers the setup so the app does not ask again on the next launch. */
export class FileOnboardingStore implements OnboardingStore {
  constructor(private readonly filePath: string) {}

  load(): PersistedOnboarding {
    try {
      const parsed = JSON.parse(
        fs.readFileSync(this.filePath, 'utf8'),
      ) as Partial<PersistedOnboarding>;
      const cloneParentDir =
        typeof parsed.cloneParentDir === 'string' && parsed.cloneParentDir.trim()
          ? parsed.cloneParentDir
          : null;
      const skippedForAdmin = parsed.skippedForAdmin === true;
      // Files from before join requests have no `teams`. Those users ask to join
      // once, and the cloner then finds their existing folders again.
      if (!Array.isArray(parsed.teams)) {
        return { ...EMPTY_ONBOARDING, cloneParentDir, skippedForAdmin };
      }
      return {
        user: parsed.user ?? null,
        teams: parsed.teams,
        clones: Array.isArray(parsed.clones) ? parsed.clones : [],
        cloneParentDir,
        skippedForAdmin,
        setupDone: parsed.setupDone === true,
        downloadStopped: parsed.downloadStopped === true,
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
