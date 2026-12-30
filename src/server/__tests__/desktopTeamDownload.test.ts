jest.mock('../db/drizzle', () => ({ db: {} }));

import { buildUpstreamUrl, GitDownloadError } from '../services/desktopGitDownloadService';
import {
  toDesktopTeamRepository,
  toRepositoryAddress,
} from '../services/desktopTeamMembershipService';

const TEAM = { adoOrg: 'amergis', adoProject: 'MaxView' };

describe('desktop team repository addresses', () => {
  it('uses the team project unless the entry names one', () => {
    expect(toRepositoryAddress(TEAM, 'Web')).toEqual({
      org: 'amergis',
      project: 'MaxView',
      repository: 'Web',
    });
    expect(toRepositoryAddress(TEAM, 'Apex/ai-pilot')).toEqual({
      org: 'amergis',
      project: 'Apex',
      repository: 'ai-pilot',
    });
  });

  it('gives a case-insensitive id and an encoded address', () => {
    expect(toDesktopTeamRepository(toRepositoryAddress(TEAM, 'My Project/My Repo'))).toEqual({
      id: 'amergis/my project/my repo',
      name: 'My Repo',
      projectName: 'My Project',
      remoteUrl: 'https://dev.azure.com/amergis/My%20Project/_git/My%20Repo',
    });
  });
});

describe('buildUpstreamUrl', () => {
  const address = { org: 'amergis', project: 'My Project', repository: 'Web' };

  it.each([
    ['https://dev.azure.com/Amergis/', 'https://dev.azure.com/Amergis/My%20Project/_git/Web'],
    ['https://amergis.visualstudio.com', 'https://amergis.visualstudio.com/My%20Project/_git/Web'],
  ])('builds the address from %s', (orgUrl, expected) => {
    expect(buildUpstreamUrl(address, orgUrl)).toBe(expected);
  });

  it('never sends the server token to another organization', () => {
    expect(() =>
      buildUpstreamUrl({ ...address, org: 'other' }, 'https://dev.azure.com/Amergis'),
    ).toThrow(GitDownloadError);
  });
});
