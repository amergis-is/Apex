import {
  PROPOSAL_READY_TEXT,
  proposalDisplayText,
  streamingProposalText,
} from '../../shared/utils/playbookProposalText';

const block = (json: string) => `\`\`\`json\n${json}\n\`\`\``;

describe('proposalDisplayText', () => {
  it('drops the json block and the marker', () => {
    expect(proposalDisplayText(`Brief.\n\n${block('{"title":"A"}')}\n\nREADY FOR APPROVAL`, true)).toBe('Brief.');
  });

  it('is not misled by a fence inside a json string', () => {
    const json = JSON.stringify({ files: [{ path: 'spec/A.md', markdown: '# A\n```json\n{}\n```\nEnd' }] });
    expect(proposalDisplayText(`Spec.\n\n${block(json)}\nREADY FOR APPROVAL`, true)).toBe('Spec.');
  });

  it('says the proposal is ready when the reply is only the block', () => {
    expect(proposalDisplayText(`${block('{}')}\nREADY FOR APPROVAL`, true)).toBe(PROPOSAL_READY_TEXT);
  });

  it('keeps json that is part of the answer', () => {
    const text = `Example:\n\n${block('{}')}\n\nDoes that fit?`;
    expect(proposalDisplayText(text, true)).toBe(text);
    const ending = `Example:\n\n${block('{}')}`;
    expect(proposalDisplayText(ending, false)).toBe(ending);
  });
});

describe('streamingProposalText', () => {
  it('hides a fence that has only started to arrive', () => {
    expect(streamingProposalText('Brief.\n``')).toEqual({ text: 'Brief.', writing: null });
  });

  it('names the file the agent writes', () => {
    expect(streamingProposalText('Spec.\n\n```json\n{"files":[{"path":"spec/A.md","markdown":"# A')).toEqual({
      text: 'Spec.', writing: 'Writing spec/A.md',
    });
  });

  it('names the issue the agent writes', () => {
    expect(streamingProposalText('```json\n{"title":"Export","body":"').writing).toBe('Writing the issue');
  });
});
