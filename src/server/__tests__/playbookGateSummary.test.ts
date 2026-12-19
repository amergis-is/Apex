import { summarizeStepOutput } from '../services/playbookGateSummary';

describe('summarizeStepOutput', () => {
  it('returns null when there is no usable output', () => {
    expect(summarizeStepOutput(null)).toBeNull();
    expect(summarizeStepOutput(undefined)).toBeNull();
    expect(summarizeStepOutput('   ')).toBeNull();
    expect(summarizeStepOutput(['a', 'b'])).toBeNull();
  });

  it('uses a plain string output as the summary', () => {
    expect(summarizeStepOutput('  Ship the change.  ')).toBe('Ship the change.');
  });

  it('prefers a summary field', () => {
    expect(
      summarizeStepOutput({ summary: 'Three issues found.', severity: 'high' }),
    ).toBe('Three issues found.');
  });

  it('lists labelled scalar fields when there is no summary field', () => {
    expect(
      summarizeStepOutput({ riskLevel: 'high', affected_services: 4, approved: false }),
    ).toBe('Risk Level: high\nAffected services: 4\nApproved: false');
  });

  it('skips nested objects, lists, and blank strings', () => {
    expect(
      summarizeStepOutput({ details: { a: 1 }, tags: ['x'], note: '  ', owner: 'Ana' }),
    ).toBe('Owner: Ana');
  });

  it('lists at most four fields', () => {
    const output = { a: '1', b: '2', c: '3', d: '4', e: '5' };
    expect(summarizeStepOutput(output)).toBe('A: 1\nB: 2\nC: 3\nD: 4');
  });

  it('returns null when an object has no scalar fields', () => {
    expect(summarizeStepOutput({ nested: { x: 1 } })).toBeNull();
  });

  it('clips long text to 600 characters with an ellipsis', () => {
    const long = 'x'.repeat(900);
    const result = summarizeStepOutput(long);
    expect(result).not.toBeNull();
    expect(result!.length).toBe(600);
    expect(result!.endsWith('…')).toBe(true);
  });
});
