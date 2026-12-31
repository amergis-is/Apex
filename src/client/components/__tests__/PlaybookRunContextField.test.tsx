import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { PlaybookStepInspector } from '../PlaybookStepInspector';

let enabled = true;
jest.mock('../../hooks/useFeatureFlags', () => ({ useFeatureFlag: () => enabled }));
jest.mock('../../hooks/useProjectSkillConfig', () => ({ useAvailableModels: () => ({ data: [], isPending: false }) }));
jest.mock('../../hooks/usePlaybookCanvas', () => ({
  ...jest.requireActual('../../hooks/usePlaybookCanvas'),
  usePlaybookSkills: () => ({ data: { skills: [] }, isPending: false }),
}));

const onChange = jest.fn();
function Inspector() {
  const [config, setConfig] = useState<Record<string, unknown>>({ prompt: 'Review.', mcpProfile: 'repository-read-only' });
  const node = { id: 'review', stepType: 'cursor-agent', config };
  return (
    <PlaybookStepInspector project="Apex" node={node} paletteItem={undefined} otherNodeIds={[]}
      priorNodeIds={[]} allNodes={[node]} paletteItems={[]} canAuthor
      onChange={(next: Record<string, unknown>) => { onChange(next); setConfig(next); }}
      onDelete={jest.fn()} onClose={jest.fn()} />
  );
}

beforeEach(() => { enabled = true; onChange.mockClear(); });

it('stores the choice, and keeps selected inputs only for Fresh', () => {
  render(<Inspector />);
  const select = screen.getByTestId('playbook-inspector-field-runContext');
  expect(select).toHaveValue('');
  fireEvent.change(select, { target: { value: 'fresh' } });
  fireEvent.click(screen.getByTestId('playbook-inspector-field-runContextInputs-testCommands'));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ runContext: 'fresh', runContextInputs: ['testCommands'] }));
  fireEvent.change(select, { target: { value: 'brief' } });
  expect(onChange).toHaveBeenLastCalledWith({ prompt: 'Review.', mcpProfile: 'repository-read-only', runContext: 'brief' });
});

it('is not offered while the flag is off', () => {
  enabled = false;
  render(<Inspector />);
  expect(screen.queryByTestId('playbook-inspector-field-runContext')).not.toBeInTheDocument();
});
