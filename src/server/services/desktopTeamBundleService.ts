import { asc, eq } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { desktopTeamBundles } from '../db/schema';
import type {
  DesktopTeamBundle,
  DesktopTeamBundleInput,
  DesktopTeamBundleMine,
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

type BundleRow = typeof desktopTeamBundles.$inferSelect;

function toBundleDto(row: BundleRow): DesktopTeamBundle {
  return {
    id: row.id,
    displayName: row.displayName,
    adoOrg: row.adoOrg,
    adoProject: row.adoProject,
    apexProject: row.apexProject,
    repositories: Array.isArray(row.repositories) ? row.repositories : [],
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

  return {
    displayName,
    adoOrg,
    adoProject,
    apexProject,
    repositories,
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

export async function listEnabledDesktopTeamBundles(): Promise<DesktopTeamBundleMine[]> {
  const rows = await db
    .select()
    .from(desktopTeamBundles)
    .where(eq(desktopTeamBundles.enabled, true))
    .orderBy(asc(desktopTeamBundles.displayName));
  return rows.map((row) => ({
    id: row.id,
    displayName: row.displayName,
    adoOrg: row.adoOrg,
    adoProject: row.adoProject,
    repositories: Array.isArray(row.repositories) ? row.repositories : [],
  }));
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
