import { parse as parseYaml } from 'yaml';

export interface PlaybookSkillFrontmatter {
  name: string;
  description: string;
  skillType: 'autonomous' | 'interactive' | null;
  outputKind: string | null;
  declaresCapabilities: boolean;
  /** The tools named in `playbook-capabilities`, in the order written. Empty when the line is absent. */
  capabilities: string[];
}

export class PlaybookSkillFrontmatterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlaybookSkillFrontmatterError';
  }
}

/** YAML frontmatter. A skill with no frontmatter block is refused. */
export function parsePlaybookSkillFrontmatter(content: string): PlaybookSkillFrontmatter {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) {
    throw new PlaybookSkillFrontmatterError('The skill needs a YAML frontmatter block.');
  }
  let parsed: unknown;
  try {
    parsed = parseYaml(match[1]);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'invalid YAML';
    throw new PlaybookSkillFrontmatterError(`The skill frontmatter is not valid YAML. ${detail}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new PlaybookSkillFrontmatterError('The skill frontmatter must be a YAML map.');
  }
  const record = parsed as Record<string, unknown>;
  const name = typeof record.name === 'string' ? record.name.trim() : '';
  const description = typeof record.description === 'string' ? record.description.trim() : '';
  if (!name) {
    throw new PlaybookSkillFrontmatterError('The skill frontmatter needs a name.');
  }
  const declaresCapabilities = Object.prototype.hasOwnProperty.call(record, 'playbook-capabilities');
  const rawCapabilities = record['playbook-capabilities'];
  if (declaresCapabilities && !Array.isArray(rawCapabilities)) {
    throw new PlaybookSkillFrontmatterError(
      'playbook-capabilities must be a list on one line, for example: playbook-capabilities: [azure-cli]',
    );
  }
  const capabilities = declaresCapabilities
    ? (rawCapabilities as unknown[]).filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
    : [];
  return {
    name,
    description,
    // Skill-type and skill-contract (output-kind) are retired.
    skillType: null,
    outputKind: null,
    declaresCapabilities,
    capabilities,
  };
}

/** The skill type a Skill declares, or null when it declares none or its frontmatter cannot be read. */
export function declaredSkillType(content: string): 'autonomous' | 'interactive' | null {
  try {
    return parsePlaybookSkillFrontmatter(content).skillType;
  } catch {
    return null;
  }
}
