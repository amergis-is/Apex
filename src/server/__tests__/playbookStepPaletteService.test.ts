import { listPlaybookStepPaletteItems } from '../services/playbookStepPaletteService';

describe('listPlaybookStepPaletteItems', () => {
  it('lists every registered production step type with JSON schemas', () => {
    const items = listPlaybookStepPaletteItems();
    const stepTypes = items.map((item) => item.stepType).sort();
    expect(stepTypes).toEqual(
      [
        'apex-action',
        'approval-gate',
        'branch',
        'build',
        'cloud-agent',
        'connector',
        'cursor-agent',
        'foreach',
        'ingest-artifact',
        'interactive-agent',
        'interview',
        'join',
        'loop-end',
        'notify',
        'until',
      ].sort()
    );
    for (const item of items) {
      expect(item.inputJsonSchema).toBeTruthy();
      expect(item.outputJsonSchema).toBeTruthy();
      expect(item.requiredPermissions.length).toBeGreaterThan(0);
    }
  });

  it('keeps interview, build, and connector out of the library', () => {
    const items = listPlaybookStepPaletteItems();
    const notAddable = items.filter((item) => !item.addable).map((item) => item.stepType).sort();
    expect(notAddable).toEqual(['build', 'connector', 'interview']);
  });

  it('keeps connector listed for existing graphs and leaves apex-action addable', () => {
    const items = listPlaybookStepPaletteItems();
    expect(items.some((item) => item.stepType === 'connector')).toBe(true);
    expect(items.find((item) => item.stepType === 'apex-action')?.addable).toBe(true);
  });
});
