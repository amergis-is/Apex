/**
 * Incident Triage Ask AI MCP server.
 *
 * Exposes one tool: `propose_servicenow_update`. The tool stores a proposal for the user to
 * confirm in the chat. It never writes to ServiceNow.
 *
 * The server is bound to one chat thread at mount time, so the model cannot target another thread.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { proposeServiceNowUpdate } from '../../services/incidentTriageProposalService';
import { MAX_NOTE_LENGTH } from '../../services/incidentTriageWorkbench';

export function createIncidentTriageMcpServer(boundThreadId: string): McpServer {
  const server = new McpServer({
    name: 'incident-triage',
    version: '1.0.0',
  });

  server.tool(
    'propose_servicenow_update',
    'Propose a change to this ServiceNow incident for the user to review. ' +
    'This tool does NOT change ServiceNow. The user sees the proposal in the chat and confirms it. ' +
    'Use it only when the user asks for a change or when you recommend one. ' +
    'Never propose customer-visible comments.',
    {
      fields: z
        .record(z.string(), z.string())
        .optional()
        .describe('ServiceNow field names mapped to new values, for example {"short_description": "..."}. Use the internal value for choice fields.'),
      workNote: z
        .string()
        .max(MAX_NOTE_LENGTH)
        .optional()
        .describe('Internal work note to add. Only support staff can read it.'),
      reason: z
        .string()
        .optional()
        .describe('One sentence for the user: why this change.'),
    },
    async ({ fields, workNote, reason }) => {
      try {
        const receipt = await proposeServiceNowUpdate({
          threadId: boundThreadId,
          fields,
          workNote,
          reason,
        });
        return { content: [{ type: 'text' as const, text: JSON.stringify({ ok: true, result: receipt }) }] };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { content: [{ type: 'text' as const, text: JSON.stringify({ error: message }) }] };
      }
    },
  );

  return server;
}
