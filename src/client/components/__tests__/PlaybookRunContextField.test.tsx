import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PlaybookCostWarningField } from '../PlaybookCostWarningField';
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

it('saves and clears the cost warning', async () => {
  const originalFetch = global.fetch;
  const fetchMock = jest.fn(async (_url: string, init?: RequestInit) => ({
    ok: true, json: async () => (init?.body ? JSON.parse(String(init.body)) : { costWarningUsd: 5 }),
  }));
  global.fetch = fetchMock as unknown as typeof fetch;
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlaybookCostWarningField project="Apex" definitionId="def-1" canManage />
    </QueryClientProvider>,
  );
  const input = screen.getByTestId('playbook-cost-warning-input');
  await waitFor(() => expect(input).toHaveValue(5));
  fireEvent.change(input, { target: { value: '-1' } });
  expect(screen.getByTestId('playbook-cost-warning-save')).toBeDisabled();
  fireEvent.change(input, { target: { value: '' } });
  fireEvent.click(screen.getByTestId('playbook-cost-warning-save'));
  await waitFor(() => expect(fetchMock).toHaveBeenLastCalledWith(
    expect.stringContaining('/def-1/cost-warning?project=Apex'),
    expect.objectContaining({ method: 'PUT', body: '{"costWarningUsd":null}' }),
  ));
  global.fetch = originalFetch;
});
