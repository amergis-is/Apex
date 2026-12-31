import type { PlaybookRunContextEntry } from '../../shared/types/playbookRunContext';
import { PLAYBOOK_RUN_CONTEXT_SECTIONS } from '../../shared/types/playbookRunContext';
import { proposalDisplayText } from '../../shared/utils/playbookProposalText';
import { stripRunContextBlock, stripStreamingRunContextBlock } from '../../shared/utils/playbookRunContextBlock';
import {
  filesReadFrom,
  parseRunContextReport,
  renderRunContext,
  RUN_CONTEXT_MAX_CHARS,
  RUN_CONTEXT_REPORT_INSTRUCTION,
  stripRunContextPrompt,
} from '../services/playbookRunContextNotes';
import { extractOutcome } from '../services/playbookSteps/agentOutcome';
import { threadConversation } from '../services/playbookSteps/agentTaskConversation';

const BLOCK = '<run-context>\n{"facts":[{"text":"Exports use CSV","source":"src/export.ts"}],"decisions":["Keep CSV"]}\n</run-context>';

function entry(over: Partial<PlaybookRunContextEntry>): PlaybookRunContextEntry {
  return {
    title: 'Spec', completedAt: '2026-12-30T10:00:00.000Z', files: [], report: 'received', omitted: [],
    facts: [], decisions: [], testCommands: [], openQuestions: [], answeredQuestions: [], ...over,
  };
}

describe('the block in a reply', () => {
  it('leaves no trace in an outcome, a chat, or a proposal', () => {
    expect(extractOutcome(`Done.\n\n${BLOCK}\n\nOUTCOME: approved`)).toEqual({ text: 'Done.', outcome: 'approved' });
    expect(stripRunContextBlock(`Done.\n\`\`\`json\n${BLOCK}\n\`\`\``)).toBe('Done.');
    const reply = `Plan.\n\`\`\`json\n{"files":[]}\n\`\`\`\n${BLOCK}\nREADY FOR APPROVAL`;
    expect(proposalDisplayText(reply, true)).toBe('Plan.');
    expect(threadConversation([
      { id: '1', role: 'user', text: `Plan it.\n\n${renderRunContext({ pins: [], entries: [], sections: ['facts'] }).text}\n\n${RUN_CONTEXT_REPORT_INSTRUCTION}`, ts: 't' },
      { id: '2', role: 'agent', text: `Done.\n${BLOCK}`, ts: 't' },
    ]).map((item) => item.text)).toEqual(['Plan it.', 'Done.']);
  });

  it('hides the block while it arrives, one character at a time', () => {
    const full = `Done.\n${BLOCK}`;
    for (let end = 'Done.\n<r'.length; end <= full.length; end += 1) {
      expect(stripStreamingRunContextBlock(full.slice(0, end))).toBe('Done.');
    }
  });

  it('keeps text that only names the tag', () => {
    const text = 'Add a <run-context> block.\n<run-context>\nnot json\n</run-context>';
    expect(stripRunContextBlock(text)).toBe(text);
    expect(stripStreamingRunContextBlock('if (a <')).toBe('if (a <');
  });

  it('keeps a prompt that Apex did not extend', () => {
    expect(stripRunContextPrompt('Write ## Run notes')).toBe('Write ## Run notes');
  });
});

describe('the report', () => {
  it('tells a missing block from an invalid one', () => {
    expect(parseRunContextReport('Done.').status).toBe('missing');
    expect(parseRunContextReport('<run-context>\n{"facts": [}\n</run-context>').status).toBe('invalid');
  });

  it('counts what is above the limit of one step', () => {
    const decisions = Array.from({ length: 45 }, (_, index) => `Decision ${index}`);
    const parsed = parseRunContextReport(`<run-context>\n${JSON.stringify({ decisions, facts: ['No source'] })}\n</run-context>`);
    expect(parsed.report.decisions).toHaveLength(40);
    expect(parsed.report.facts).toEqual([{ text: 'No source', source: 'no source given' }]);
    expect(parsed.omitted).toEqual([{ section: 'decisions', count: 5, items: decisions.slice(40) }]);
  });
});

it('names a file the same way in every step and tool', () => {
  expect(filesReadFrom([
    { type: 'tool_call', toolName: 'Read', input: { path: '/tmp/apex-interactive-thread/t-1/src/a.ts' } },
    { type: 'tool_status', toolName: 'mcp', args: { toolName: 'get_skill_file', args: { path: 'src/a.ts' } } },
    { type: 'tool_call', toolName: 'read_file', input: { target_file: '/tmp/apex-document-attempt-Ab12Cd/src/b.ts' } },
    { type: 'tool_call', toolName: 'Shell', input: { path: 'src/c.ts' } },
  ])).toEqual(['src/a.ts', 'src/b.ts']);
});

describe('the notes', () => {
  it('stays inside the limit and says what it left out', () => {
    const facts = Array.from({ length: 80 }, (_, index) => ({ text: `Fact ${index} ${'x'.repeat(300)}`, source: 'a.ts' }));
    const notes = renderRunContext({
      pins: [], sections: PLAYBOOK_RUN_CONTEXT_SECTIONS,
      entries: [entry({ facts, decisions: ['Keep CSV'], files: ['z.ts'] })],
    });
    expect(notes.text.length).toBeLessThanOrEqual(RUN_CONTEXT_MAX_CHARS);
    expect(notes.text).toContain('Keep CSV [Spec]');
    const left = notes.omitted.find((item) => item.section === 'facts')!;
    expect(left.count).toBe(80 - notes.text.split('\n- Fact ').length + 1);
    expect(notes.text).toContain(`Left out because of the size limit: ${left.count} facts`);
  });

  it('drops an open question that a later step answered', () => {
    const { text } = renderRunContext({
      pins: [], sections: PLAYBOOK_RUN_CONTEXT_SECTIONS,
      entries: [entry({ title: 'Plan', answeredQuestions: ['Which format?'] }), entry({ openQuestions: ['Which format?', 'Which limit?'] })],
    });
    expect(text).toContain('Which limit? [Spec]');
    expect(text).not.toContain('Which format?');
  });

  it('gives a Fresh step only the selected sections', () => {
    const entries = [entry({ decisions: ['Keep CSV'], testCommands: ['npm test'] })];
    expect(renderRunContext({ pins: [], entries, sections: [] }).text).toBe('');
    const { text } = renderRunContext({ pins: [], entries, sections: ['testCommands'] });
    expect(text).toContain('npm test');
    expect(text).not.toContain('Keep CSV');
  });

  it('names a step that sent no report', () => {
    expect(renderRunContext({ pins: [], entries: [entry({ report: 'missing' })], sections: ['facts'] }).text)
      .toContain('sent no usable report, so the notes can miss what they found: Spec.');
  });
});
