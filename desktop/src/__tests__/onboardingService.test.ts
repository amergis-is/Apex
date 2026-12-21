import { DemoIdentityProvider } from '../main/services/identity/demoIdentityProvider';
import { MemoryOnboardingStore } from '../main/services/onboarding/onboardingStore';
import { OnboardingService } from '../main/services/onboarding/onboardingService';
import { DemoOrgDirectory } from '../main/services/orgDirectory/demoOrgDirectory';

function createService(store = new MemoryOnboardingStore()): OnboardingService {
  return new OnboardingService({
    identity: new DemoIdentityProvider(),
    directory: new DemoOrgDirectory(),
    store,
  });
}

describe('OnboardingService', () => {
  it('walks sign-in, project, repos, then complete', async () => {
    const service = createService();
    expect(service.getState().step).toBe('sign-in');

    expect((await service.signIn()).step).toBe('select-project');
    const projects = await service.listProjects();
    expect((await service.selectProject(projects[0].id)).step).toBe('select-repos');

    const repos = await service.listRepos();
    const state = await service.selectRepos([repos[0].id]);
    expect(state.step).toBe('complete');
    expect(state.repos).toHaveLength(1);
  });

  it('remembers choices across launches', async () => {
    const store = new MemoryOnboardingStore();
    const first = createService(store);
    await first.signIn();
    const [project] = await first.listProjects();
    await first.selectProject(project.id);
    const [repo] = await first.listRepos();
    await first.selectRepos([repo.id]);

    expect(createService(store).getState().step).toBe('complete');
  });

  it('rejects calls made out of order and ids outside the lists', async () => {
    const service = createService();
    await expect(service.listProjects()).rejects.toThrow('Sign in first');

    await service.signIn();
    await expect(service.listRepos()).rejects.toThrow('Select a project first');
    await expect(service.selectProject('nope')).rejects.toThrow('not in your list');

    const [project] = await service.listProjects();
    await service.selectProject(project.id);
    await expect(service.selectRepos([])).rejects.toThrow('at least one');
    await expect(service.selectRepos(['nope'])).rejects.toThrow('not in the selected project');
  });

  it('reset returns to sign-in', async () => {
    const service = createService();
    await service.signIn();
    expect(service.reset().step).toBe('sign-in');
  });
});
