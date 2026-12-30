import { parseAdoRepoLink } from '../adoRepoLink';

describe('parseAdoRepoLink', () => {
  it('reads browser, clone and old-style links', () => {
    const expected = { org: 'amergis', project: 'MaxView', repository: 'MaxView' };
    for (const link of [
      'https://dev.azure.com/amergis/MaxView/_git/MaxView',
      'https://dev.azure.com/amergis/MaxView/_git/MaxView/pullrequests?_a=mine',
      'https://amergis@dev.azure.com/amergis/MaxView/_git/MaxView',
      'https://amergis.visualstudio.com/MaxView/_git/MaxView',
    ]) {
      expect(parseAdoRepoLink(link)).toEqual(expected);
    }
    expect(parseAdoRepoLink('https://dev.azure.com/amergis/My%20Project/_git/api')?.project).toBe(
      'My Project',
    );
  });

  it('returns null for other text', () => {
    for (const value of [
      'MaxView',
      'https://github.com/amergis/MaxView',
      'https://dev.azure.com/amergis/MaxView',
      'https://dev.azure.com/amergis/_git/MaxView',
    ]) {
      expect(parseAdoRepoLink(value)).toBeNull();
    }
  });
});
