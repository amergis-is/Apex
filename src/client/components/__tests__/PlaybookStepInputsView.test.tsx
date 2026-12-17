/**
 * @jest-environment jsdom
 */
import { render, screen } from '@testing-library/react';
import { PlaybookStepInputsView, buildResolvedBindingRows } from '../PlaybookStepInputsView';

describe('PlaybookStepInputsView', () => {
  it('shows an empty message when no inputs or config exist', () => {
    render(<PlaybookStepInputsView inputInline={null} stepConfig={null} />);
    expect(screen.getByTestId('playbook-step-inputs-empty')).toBeTruthy();
  });

  it('pairs resolved inputs with their ${...} bindings from node config', () => {
    render(
      <PlaybookStepInputsView
        inputInline={{ subject: 'Approve PR #42', summary: 'All checks passed' }}
        stepConfig={{
          subject: 'Approve ${steps.draft.title}',
          summary: '${steps.draft.summary}',
          staticFlag: true,
        }}
      />,
    );

    expect(screen.getByText('${steps.draft.title}')).toBeTruthy();
    expect(screen.getByText('Approve PR #42')).toBeTruthy();
    expect(screen.getByText('${steps.draft.summary}')).toBeTruthy();
    expect(screen.getByText('All checks passed')).toBeTruthy();
    expect(screen.getByTestId('playbook-step-input-staticFlag')).toHaveTextContent(
      'Not recorded in run input',
    );
  });

  it('extracts nested bindings from arrays and objects', () => {
    const rows = buildResolvedBindingRows(
      { payload: { ids: ['1', '2'] } },
      { payload: { ids: ['${steps.a.id}', '${run.input.extraId}'] } },
    );
    expect(rows[0].bindings).toEqual(['${steps.a.id}', '${run.input.extraId}']);
  });
});
