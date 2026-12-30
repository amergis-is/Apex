import { asc, eq } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { desktopTeamBundles } from '../db/schema';
import type {
  DesktopTeamBundle,
  DesktopTeamBundleInput,
} from '../../shared/types/desktopTeams';

export type DesktopTeamBundleErrorKind = 'INVALID' | 'NOT_FOUND';

export class DesktopTeamBundleError extends Error {
  readonly kind: DesktopTeamBundleErrorKind;

  constructor(kind: DesktopTeamBundleErrorKind, message: string) {
    super(message);
    this.name = 'DesktopTeamBundleError';
    this.kind = kind;
  }
}

const ADO_ORG_PATTERN = /^[A-Za-z0-9._-]+$/;
const MAX_REPOSITORIES = 200;
const MAX_RULES_LENGTH = 20_000;
const MAX_DESCRIPTION_LENGTH = 300;

type BundleRow = typeof desktopTeamBundles.$inferSelect;

function toBundleDto(row: BundleRow): DesktopTeamBundle {
  return {
    id: row.id,
    displayName: row.displayName,
    description: row.description,
    adoOrg: row.adoOrg,
    adoProject: row.adoProject,
    apexProject: row.apexProject,
    repositories: Array.isArray(row.repositories) ? row.repositories : [],
    rules: row.rules,
    enabled: row.enabled,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Validates and normalizes admin input. Repository names are trimmed and
 * de-duplicated (case-insensitive). Throws DesktopTeamBundleError on bad input.
 */
export function validateDesktopTeamBundleInput(
  input: DesktopTeamBundleInput,
): Required<Omit<DesktopTeamBundleInput, 'enabled'>> & { enabled: boolean } {
  const displayName = typeof input?.displayName === 'string' ? input.displayName.trim() : '';
  if (!displayName) {
    throw new DesktopTeamBundleError('INVALID', 'Display name is required.');
  }
  if (displayName.length > 120) {
    throw new DesktopTeamBundleError(
      'INVALID',
      'Display name must be 120 characters or fewer.',
    );
  }

  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw new DesktopTeamBundleError(
      'INVALID',
      `Description must be ${MAX_DESCRIPTION_LENGTH} characters or fewer.`,
    );
  }

  const adoOrg = typeof input?.adoOrg === 'string' ? input.adoOrg.trim() : '';
  if (!ADO_ORG_PATTERN.test(adoOrg)) {
    throw new DesktopTeamBundleError(
      'INVALID',
      'ADO organization is required and may only contain letters, numbers, dots, underscores, and hyphens.',
    );
  }

  const adoProject = typeof input?.adoProject === 'string' ? input.adoProject.trim() : '';
  if (!adoProject) {
    throw new DesktopTeamBundleError('INVALID', 'ADO project is required.');
  }

  const apexProjectRaw =
    typeof input?.apexProject === 'string' ? input.apexProject.trim() : '';
  const apexProject = apexProjectRaw ? apexProjectRaw : null;

  if (!Array.isArray(input?.repositories) || input.repositories.length === 0) {
    throw new DesktopTeamBundleError('INVALID', 'Select at least one repository.');
  }
  const seen = new Set<string>();
  const repositories: string[] = [];
  for (const repo of input.repositories) {
    const name = typeof repo === 'string' ? repo.trim() : '';
    if (!name) continue;
    // `Repo`, or `Project/Repo` for a repository in another ADO project.
    const parts = name.split('/');
    if (parts.length > 2 || parts.some((part) => !part.trim())) {
      throw new DesktopTeamBundleError(
        'INVALID',
        `"${name}" is not a valid repository. Use Repo or Project/Repo.`,
      );
    }
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    repositories.push(name);
  }
  if (repositories.length === 0) {
    throw new DesktopTeamBundleError('INVALID', 'Select at least one repository.');
  }
  if (repositories.length > MAX_REPOSITORIES) {
    throw new DesktopTeamBundleError(
      'INVALID',
      `A bundle may contain at most ${MAX_REPOSITORIES} repositories.`,
    );
  }

  const rules = typeof input.rules === 'string' ? input.rules.trim() : '';
  if (rules.length > MAX_RULES_LENGTH) {
    throw new DesktopTeamBundleError(
      'INVALID',
      `Team rules must be ${MAX_RULES_LENGTH} characters or fewer.`,
    );
  }

  return {
    displayName,
    description,
    adoOrg,
    adoProject,
    apexProject,
    repositories,
    rules,
    enabled: input.enabled !== false,
  };
}

export async function listDesktopTeamBundles(): Promise<DesktopTeamBundle[]> {
  const rows = await db
    .select()
    .from(desktopTeamBundles)
    .orderBy(asc(desktopTeamBundles.displayName));
  return rows.map(toBundleDto);
}

export async function createDesktopTeamBundle(
  input: DesktopTeamBundleInput,
): Promise<DesktopTeamBundle> {
  const values = validateDesktopTeamBundleInput(input);
  const [row] = await db.insert(desktopTeamBundles).values(values).returning();
  return toBundleDto(row);
}

export async function updateDesktopTeamBundle(
  id: string,
  input: DesktopTeamBundleInput,
): Promise<DesktopTeamBundle> {
  const values = validateDesktopTeamBundleInput(input);
  const [row] = await db
    .update(desktopTeamBundles)
    .set({ ...values, updatedAt: new Date().toISOString() })
    .where(eq(desktopTeamBundles.id, id))
    .returning();
  if (!row) {
    throw new DesktopTeamBundleError('NOT_FOUND', 'Desktop team bundle not found.');
  }
  return toBundleDto(row);
}

export async function deleteDesktopTeamBundle(id: string): Promise<void> {
  const [row] = await db
    .delete(desktopTeamBundles)
    .where(eq(desktopTeamBundles.id, id))
    .returning({ id: desktopTeamBundles.id });
  if (!row) {
    throw new DesktopTeamBundleError('NOT_FOUND', 'Desktop team bundle not found.');
  }
}
