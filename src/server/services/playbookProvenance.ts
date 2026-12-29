/**
 * The provenance footer on text a Playbook writes to Azure DevOps: a comment or a work item it
 * creates. It names the Playbook, the run, and who started it, so a reader can trace the text back
 * to the run console.
 */
import { eq } from 'drizzle-orm';
import { db } from '../db/drizzle';
import {
  appUsers,
  playbookDefinitionVersions,
  playbookDefinitions,
  playbookRuns,
  playbookStepRuns,
} from '../db/schema';

export interface PlaybookProvenance {
  playbookName: string;
  versionNumber: number;
  runId: string;
  initiatorDisplayName: string;
  /** Null when the server has no public URL, so the footer names the Playbook without a link. */
  runConsoleUrl: string | null;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function playbookRunConsoleUrl(runId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const base = (env.PUBLIC_APP_URL ?? env.APEX_URL ?? '').trim().replace(/\/+$/, '');
  return base ? `${base}/playbooks/runs/${encodeURIComponent(runId)}` : null;
}

/** The footer as Azure DevOps HTML, starting with a rule so it reads as separate from the body. */
export function playbookProvenanceHtml(provenance: PlaybookProvenance): string {
  const label = escapeHtml(`${provenance.playbookName} v${provenance.versionNumber}`);
  const playbook = provenance.runConsoleUrl
    ? `<a href="${escapeHtml(provenance.runConsoleUrl)}">${label}</a>`
    : label;
  const shortRunId = escapeHtml(provenance.runId.slice(0, 8));
  const initiator = escapeHtml(provenance.initiatorDisplayName);
  return `<hr><p><em>Automated by <strong>Apex Playbook</strong>: ${playbook} · Run <code>${shortRunId}</code> · Initiated by ${initiator}</em></p>`;
}

/** Escapes the Markdown characters that could change how a name or an email displays. */
function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_[\]<>]/g, (character) => `\\${character}`);
}

/** The footer as Markdown, for a pull request description. Azure DevOps renders Markdown there. */
export function playbookProvenanceMarkdown(provenance: PlaybookProvenance): string {
  const label = escapeMarkdown(`${provenance.playbookName} v${provenance.versionNumber}`);
  const playbook = provenance.runConsoleUrl ? `[${label}](${provenance.runConsoleUrl})` : label;
  const shortRunId = provenance.runId.slice(0, 8);
  const initiator = escapeMarkdown(provenance.initiatorDisplayName);
  return `---\n*Automated by **Apex Playbook**: ${playbook} · Run \`${shortRunId}\` · Initiated by ${initiator}*`;
}

export async function loadPlaybookProvenance(runId: string): Promise<PlaybookProvenance | null> {
  const [row] = await db
    .select({
      playbookName: playbookDefinitions.name,
      versionNumber: playbookDefinitionVersions.versionNumber,
      initiatorUserId: playbookRuns.initiatorUserId,
    })
    .from(playbookRuns)
    .innerJoin(playbookDefinitionVersions, eq(playbookRuns.definitionVersionId, playbookDefinitionVersions.id))
    .innerJoin(playbookDefinitions, eq(playbookDefinitionVersions.definitionId, playbookDefinitions.id))
    .where(eq(playbookRuns.id, runId))
    .limit(1);
  if (!row) return null;

  const initiator = await db.query.appUsers.findFirst({
    where: eq(appUsers.oid, row.initiatorUserId),
    columns: { displayName: true },
  });
  return {
    playbookName: row.playbookName,
    versionNumber: row.versionNumber,
    runId,
    initiatorDisplayName: initiator?.displayName?.trim() || 'an Apex user',
    runConsoleUrl: playbookRunConsoleUrl(runId),
  };
}

/**
 * The footer HTML for a run, or an empty string when the run cannot be loaded. The footer is
 * decoration, so a failed lookup is logged and the write goes ahead without it.
 */
export async function provenanceHtmlForRun(runId: string): Promise<string> {
  try {
    const provenance = await loadPlaybookProvenance(runId);
    return provenance ? playbookProvenanceHtml(provenance) : '';
  } catch (err) {
    console.warn('[playbook] could not load provenance for the footer', JSON.stringify({
      runId,
      error: err instanceof Error ? err.message : String(err),
    }));
    return '';
  }
}

/**
 * The Markdown footer for a Cloud Agent run's pull request, found through the Playbook step that
 * started the agent. Empty for any other agent run, or when the lookup fails.
 */
export async function provenanceMarkdownForAgentRun(agentRunId: string): Promise<string> {
  try {
    const [step] = await db
      .select({ runId: playbookStepRuns.runId })
      .from(playbookStepRuns)
      .where(eq(playbookStepRuns.agentRunId, agentRunId))
      .limit(1);
    if (!step) return '';
    const provenance = await loadPlaybookProvenance(step.runId);
    return provenance ? playbookProvenanceMarkdown(provenance) : '';
  } catch (err) {
    console.warn('[playbook] could not load provenance for the pull request footer', JSON.stringify({
      agentRunId,
      error: err instanceof Error ? err.message : String(err),
    }));
    return '';
  }
}
