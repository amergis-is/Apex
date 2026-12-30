/**
 * A Playbook agent may use only an MCP profile that the server has verified as read-only.
 * Publish refuses every other profile, including one that was never configured.
 */
import type { PlaybookGraph } from '../../shared/types/playbook';
import {
  PlaybookMcpCapabilityError,
  assertCursorAgentsUseReadOnlyMcp,
  resolvePlaybookMcpCapability,
} from '../services/playbookMcpCapabilityService';

function agentGraph(mcpProfile: string | undefined): PlaybookGraph {
  return {
    nodes: [{
      id: 'other-agent',
      stepType: 'cursor-agent',
      config: {
        skillPath: '.cursor/skills/app-knowledge/SKILL.md',
        prompt: 'Read the repository.',
        ...(mcpProfile === undefined ? {} : { mcpProfile }),
      },
    }],
    edges: [],
  };
}

describe('Playbook MCP capability', () => {
  it('VT-02 treats the authoritative repository profile as read-only', () => {
    expect(resolvePlaybookMcpCapability('repository-read-only')).toEqual({
      mode: 'read',
      serverKeys: ['github-repo'],
      evidence: expect.arrayContaining([expect.stringMatching(/read-only/i)]),
    });
  });

  it('accepts a cursor-agent step that uses the read-only profile', () => {
    expect(() => assertCursorAgentsUseReadOnlyMcp(agentGraph('repository-read-only'))).not.toThrow();
  });

  it.each([
    ['write-capable', 'ado-skills', 'write'],
    ['unknown', 'not-registered', 'unknown'],
    ['missing', undefined, 'unknown'],
  ])('VT-03/04 refuses %s cursor-agent MCP at publish time', (_case, mcpProfile, mode) => {
    expect(resolvePlaybookMcpCapability(mcpProfile).mode).toBe(mode);
    expect(() => assertCursorAgentsUseReadOnlyMcp(agentGraph(mcpProfile))).toThrow(
      PlaybookMcpCapabilityError,
    );
  });

  it('names the step and the refused profile', () => {
    expect(() => assertCursorAgentsUseReadOnlyMcp(agentGraph('ado-skills'))).toThrow(
      /other-agent.*ado-skills/is,
    );
  });
});
