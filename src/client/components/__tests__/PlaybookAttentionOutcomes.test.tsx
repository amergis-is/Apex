import { fireEvent, render, screen } from '@testing-library/react';
import { PlaybookStepInspector } from '../PlaybookStepInspector';

jest.mock('../../hooks/useProjectSkillConfig', () => ({
  useAvailableModels: () => ({ data: [], isPending: false }),
}));
jest.mock('../../hooks/useFeatureFlags', () => ({ useFeatureFlag: () => false }));
jest.mock('../../hooks/usePlaybookCanvas', () => ({
  ...jest.requireActual('../../hooks/usePlaybookCanvas'),
  usePlaybookSkills: () => ({ data: { skills: [] }, isPending: false }),
}));

it('marks a result as needing attention and forgets the mark with the result', () => {
  const onChange = jest.fn();
  const view = (config: Record<string, unknown>) => {
    const node = { id: 'review', stepType: 'cursor-agent', config: { prompt: 'Review.', mcpProfile: 'repository-read-only', ...config } };
    return (
      <PlaybookStepInspector project="Apex" node={node} paletteItem={undefined} otherNodeIds={[]}
        priorNodeIds={[]} allNodes={[node]} paletteItems={[]} canAuthor onChange={onChange}
        onDelete={jest.fn()} onClose={jest.fn()} />
    );
  };
  const { rerender } = render(view({ outcomes: ['ok', 'bad'] }));
  fireEvent.click(screen.getByTestId('playbook-outcome-attention-bad'));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ outcomes: ['ok', 'bad'], attentionOutcomes: ['bad'] }));

  rerender(view({ outcomes: ['ok', 'bad'], attentionOutcomes: ['bad'] }));
  fireEvent.click(screen.getByTestId('playbook-outcome-remove-bad'));
  expect(onChange.mock.lastCall![0]).not.toHaveProperty('attentionOutcomes');
});
