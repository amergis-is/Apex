import fs from 'node:fs';
import path from 'node:path';
import type { DesktopUser, OrgProject, OrgRepo } from '../../../shared/onboarding';

export interface PersistedOnboarding {
  user: DesktopUser | null;
  project: OrgProject | null;
  repos: OrgRepo[];
}

export interface OnboardingStore {
  load(): PersistedOnboarding;
  save(value: PersistedOnboarding): void;
}

export const EMPTY_ONBOARDING: PersistedOnboarding = { user: null, project: null, repos: [] };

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
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedOnboarding>;
      return {
        user: parsed.user ?? null,
        project: parsed.project ?? null,
        repos: Array.isArray(parsed.repos) ? parsed.repos : [],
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
