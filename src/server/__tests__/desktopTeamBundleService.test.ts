import {
  DesktopTeamBundleError,
  validateDesktopTeamBundleInput,
} from '../services/desktopTeamBundleService';
import type { DesktopTeamBundleInput } from '../../shared/types/desktopTeams';

function validInput(overrides: Partial<DesktopTeamBundleInput> = {}): DesktopTeamBundleInput {
  return {
    displayName: 'MaxView Support',
    adoOrg: 'amergis',
    adoProject: 'MaxView',
    repositories: ['MaxView', 'MaxView.Api'],
    ...overrides,
  };
}

describe('validateDesktopTeamBundleInput', () => {
  it('trims fields and keeps a clean input', () => {
    const result = validateDesktopTeamBundleInput(
      validInput({
        displayName: '  MaxView Support  ',
        adoOrg: ' amergis ',
        adoProject: ' MaxView ',
        apexProject: ' MaxView ',
        repositories: [' MaxView ', 'MaxView.Api'],
      }),
    );
    expect(result).toEqual({
      displayName: 'MaxView Support',
      adoOrg: 'amergis',
      adoProject: 'MaxView',
      apexProject: 'MaxView',
      repositories: ['MaxView', 'MaxView.Api'],
      rules: '',
      description: '',
      enabled: true,
    });
  });

  it('de-duplicates repositories case-insensitively, keeping the first name', () => {
    const result = validateDesktopTeamBundleInput(
      validInput({ repositories: ['MaxView.Api', 'maxview.api', 'MAXVIEW', 'MaxView'] }),
    );
    expect(result.repositories).toEqual(['MaxView.Api', 'MaxView']);
  });

  it('keeps a repository from another project and trims rules', () => {
    const result = validateDesktopTeamBundleInput(
      validInput({ repositories: ['Apex/ai-pilot'], rules: '  Be brief.  ', description: ' For support. ' }),
    );
    expect(result.repositories).toEqual(['Apex/ai-pilot']);
    expect(result.rules).toBe('Be brief.');
    expect(result.description).toBe('For support.');
  });

  it('normalizes a blank or missing Apex project to null', () => {
    expect(validateDesktopTeamBundleInput(validInput({ apexProject: '  ' })).apexProject).toBeNull();
    expect(validateDesktopTeamBundleInput(validInput()).apexProject).toBeNull();
  });

  it('defaults enabled to true and keeps an explicit false', () => {
    expect(validateDesktopTeamBundleInput(validInput()).enabled).toBe(true);
    expect(validateDesktopTeamBundleInput(validInput({ enabled: false })).enabled).toBe(false);
  });

  it.each([
    ['empty display name', { displayName: '   ' }],
    ['empty ADO organization', { adoOrg: '' }],
    ['ADO organization with spaces', { adoOrg: 'my org' }],
    ['ADO organization with a slash', { adoOrg: 'my/org' }],
    ['empty ADO project', { adoProject: '' }],
    ['no repositories', { repositories: [] }],
    ['only blank repository names', { repositories: ['  ', ''] }],
    ['a repository with two slashes', { repositories: ['a/b/c'] }],
    ['a repository with no project before the slash', { repositories: ['/repo'] }],
    ['a description that is too long', { description: 'x'.repeat(301) }],
    ['rules that are too long', { rules: 'x'.repeat(20_001) }],
  ])('rejects %s', (_label, overrides) => {
    expect(() =>
      validateDesktopTeamBundleInput(validInput(overrides as Partial<DesktopTeamBundleInput>)),
    ).toThrow(DesktopTeamBundleError);
  });

  it('throws an INVALID error for bad input', () => {
    try {
      validateDesktopTeamBundleInput(validInput({ displayName: '' }));
      throw new Error('expected validation to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(DesktopTeamBundleError);
      expect((error as DesktopTeamBundleError).kind).toBe('INVALID');
    }
  });
});
