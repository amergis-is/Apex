import fs from 'node:fs/promises';
import path from 'node:path';
import type { OrgTeam } from '../../../shared/onboarding';
import { toSafeFolderName } from './repoCloner';

const FILE_PREFIX = 'apex-team-';

/**
 * Writes one rule file per team into `<workspace>/.cursor/rules`, where the
 * local agent reads project rules. The workspace is the folder above the
 * repositories, so no repository changes. Removes files of teams that no
 * longer apply. Returns true when any file changed.
 */
export async function writeTeamRules(
  workspaceDir: string,
  teams: Array<Pick<OrgTeam, 'id' | 'name' | 'rules'>>,
): Promise<boolean> {
  const rulesDir = path.join(workspaceDir, '.cursor', 'rules');
  const wanted = new Map<string, string>();
  for (const team of teams) {
    if (!team.rules.trim()) continue;
    wanted.set(
      `${FILE_PREFIX}${toSafeFolderName(team.id)}.mdc`,
      `---\ndescription: ${JSON.stringify(`Team rules for ${team.name}`)}\nalwaysApply: true\n---\n\n${team.rules.trim()}\n`,
    );
  }

  let changed = false;
  const existing = await fs.readdir(rulesDir).catch(() => [] as string[]);
  for (const name of existing) {
    if (!name.startsWith(FILE_PREFIX) || !name.endsWith('.mdc') || wanted.has(name)) continue;
    await fs.rm(path.join(rulesDir, name), { force: true });
    changed = true;
  }
  if (wanted.size > 0) await fs.mkdir(rulesDir, { recursive: true });
  for (const [name, content] of wanted) {
    const filePath = path.join(rulesDir, name);
    const current = await fs.readFile(filePath, 'utf8').catch(() => null);
    if (current === content) continue;
    await fs.writeFile(filePath, content, 'utf8');
    changed = true;
  }
  return changed;
}
