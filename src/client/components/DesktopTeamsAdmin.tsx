import React, { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import type { DesktopTeamBundle } from '../../shared/types/desktopTeams';
import {
  useBuildAllowlistRepositories,
  useCreateDesktopTeamBundle,
  useDeleteDesktopTeamBundle,
  useDesktopTeamBundles,
  usePlatformAdminProjects,
  useUpdateDesktopTeamBundle,
} from '../hooks/usePlatformAdmin';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import styles from './PlatformAdmin.module.css';

const schema = z.object({
  displayName: z.string().trim().min(1, 'Display name is required'),
  adoOrg: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]+$/, 'Enter a valid ADO organization name'),
  adoProject: z.string().trim().min(1, 'ADO project is required'),
  apexProject: z.string().optional(),
  enabled: z.boolean(),
});

type FormValues = z.infer<typeof schema>;

const EMPTY_FORM: FormValues = {
  displayName: '',
  adoOrg: '',
  adoProject: '',
  apexProject: '',
  enabled: true,
};

export const DesktopTeamsAdmin: React.FC = () => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedRepos, setSelectedRepos] = useState<string[]>([]);
  const [manualRepo, setManualRepo] = useState('');
  const [repoError, setRepoError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DesktopTeamBundle | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: EMPTY_FORM,
  });

  // eslint-disable-next-line react-hooks/incompatible-library -- RHF watch() is intentionally unmemoizable
  const watchedApexProject = watch('apexProject') ?? '';
  const listQuery = useDesktopTeamBundles();
  const projectsQuery = usePlatformAdminProjects();
  const candidateReposQuery = useBuildAllowlistRepositories(watchedApexProject || null);
  const createBundle = useCreateDesktopTeamBundle();
  const updateBundle = useUpdateDesktopTeamBundle();
  const removeBundle = useDeleteDesktopTeamBundle();

  const bundles = listQuery.data ?? [];
  const projects = projectsQuery.data ?? [];
  const candidateRepos = candidateReposQuery.data ?? [];
  const pending = createBundle.isPending || updateBundle.isPending || removeBundle.isPending;
  const formError =
    createBundle.error?.message ?? updateBundle.error?.message ?? repoError ?? null;

  const toggleRepo = (repo: string, checked: boolean): void => {
    setRepoError(null);
    setSelectedRepos((previous) =>
      checked
        ? previous.some((name) => name.toLowerCase() === repo.toLowerCase())
          ? previous
          : [...previous, repo]
        : previous.filter((name) => name.toLowerCase() !== repo.toLowerCase()),
    );
  };

  const addManualRepo = (): void => {
    const name = manualRepo.trim();
    if (!name) return;
    setRepoError(null);
    setSelectedRepos((previous) =>
      previous.some((repo) => repo.toLowerCase() === name.toLowerCase())
        ? previous
        : [...previous, name],
    );
    setManualRepo('');
  };

  const startEdit = (bundle: DesktopTeamBundle): void => {
    setStatusMessage(null);
    setRepoError(null);
    setEditingId(bundle.id);
    setSelectedRepos(bundle.repositories);
    reset({
      displayName: bundle.displayName,
      adoOrg: bundle.adoOrg,
      adoProject: bundle.adoProject,
      apexProject: bundle.apexProject ?? '',
      enabled: bundle.enabled,
    });
  };

  const cancelEdit = (): void => {
    setEditingId(null);
    setSelectedRepos([]);
    setRepoError(null);
    reset(EMPTY_FORM);
  };

  const onSubmit = async (values: FormValues): Promise<void> => {
    setStatusMessage(null);
    if (selectedRepos.length === 0) {
      setRepoError('Select at least one repository.');
      return;
    }
    const input = {
      displayName: values.displayName.trim(),
      adoOrg: values.adoOrg.trim(),
      adoProject: values.adoProject.trim(),
      apexProject: values.apexProject?.trim() ? values.apexProject.trim() : null,
      repositories: selectedRepos,
      enabled: values.enabled,
    };
    try {
      if (editingId) {
        await updateBundle.mutateAsync({ id: editingId, input });
        setStatusMessage(`Updated team "${input.displayName}".`);
        cancelEdit();
      } else {
        await createBundle.mutateAsync(input);
        setStatusMessage(`Created team "${input.displayName}".`);
        setSelectedRepos([]);
        reset(EMPTY_FORM);
      }
    } catch {
      // The mutation error is shown above the form.
    }
  };

  return (
    <section className={styles.section} aria-labelledby="desktop-teams-title">
      <div className={styles.sectionHeader}>
        <div>
          <h2 id="desktop-teams-title" className={styles.sectionTitle}>Desktop Teams</h2>
          <p className={styles.sectionHint}>
            Map a team name to an ADO project and its repositories. Desktop users pick the team
            name. Apex saves those repositories on their computer. Large or sensitive
            repositories stay out unless you add them here.
          </p>
        </div>
        <span className={styles.countBadge}>{bundles.length} teams</span>
      </div>

      {(listQuery.isError || formError) && (
        <div className={styles.error} role="alert">
          {formError ?? listQuery.error?.message ?? 'Could not load desktop teams'}
        </div>
      )}

      <form
        className={styles.menuForm}
        onSubmit={(event) => void handleSubmit(onSubmit)(event)}
        {...{ 'data-testid': 'platform-admin-desktop-teams-form' }}
      >
        <h3 className={styles.cardTitle}>
          {editingId ? 'Edit team bundle' : 'Create team bundle'}
        </h3>

        <label className={styles.label} htmlFor="desktop-team-display-name">
          Display name (shown to desktop users)
          <input
            id="desktop-team-display-name"
            className={styles.input}
            disabled={pending}
            {...register('displayName')}
            {...{ 'data-testid': 'platform-admin-desktop-team-display-name' }}
          />
        </label>
        {errors.displayName && (
          <p className={styles.fieldError}>{errors.displayName.message}</p>
        )}

        <label className={styles.label} htmlFor="desktop-team-ado-org">
          ADO organization
          <input
            id="desktop-team-ado-org"
            className={styles.input}
            disabled={pending}
            {...register('adoOrg')}
            {...{ 'data-testid': 'platform-admin-desktop-team-ado-org' }}
          />
        </label>
        {errors.adoOrg && <p className={styles.fieldError}>{errors.adoOrg.message}</p>}

        <label className={styles.label} htmlFor="desktop-team-ado-project">
          ADO project
          <input
            id="desktop-team-ado-project"
            className={styles.input}
            disabled={pending}
            {...register('adoProject')}
            {...{ 'data-testid': 'platform-admin-desktop-team-ado-project' }}
          />
        </label>
        {errors.adoProject && (
          <p className={styles.fieldError}>{errors.adoProject.message}</p>
        )}

        <label className={styles.label} htmlFor="desktop-team-apex-project">
          Apex project (optional)
          <select
            id="desktop-team-apex-project"
            className={styles.input}
            disabled={pending || projectsQuery.isLoading}
            {...register('apexProject')}
            {...{ 'data-testid': 'platform-admin-desktop-team-apex-project' }}
          >
            <option value="">None</option>
            {projects.map((project) => (
              <option key={project.id} value={project.name}>{project.name}</option>
            ))}
          </select>
        </label>

        <div>
          <p className={styles.label}>Repositories</p>
          <p className={styles.muted}>
            Repositories configured in Project Settings for the Apex project above appear as
            suggestions. You can also type a repository name.
          </p>
          {candidateReposQuery.isLoading && (
            <p className={styles.muted}>Loading repositories…</p>
          )}
          {candidateRepos.length > 0 && (
            <div className={styles.userAccessList} role="list" aria-label="Candidate repositories">
              {candidateRepos.map((repo) => (
                <label key={repo} className={styles.checkboxRow} role="listitem">
                  <input
                    type="checkbox"
                    checked={selectedRepos.some(
                      (name) => name.toLowerCase() === repo.toLowerCase(),
                    )}
                    onChange={(event) => toggleRepo(repo, event.target.checked)}
                    {...{ 'data-testid': `platform-admin-desktop-team-repo-${repo}` }}
                  />
                  <span>{repo}</span>
                </label>
              ))}
            </div>
          )}
          <div className={styles.formActions}>
            <input
              aria-label="Repository name"
              className={styles.input}
              value={manualRepo}
              onChange={(event) => setManualRepo(event.target.value)}
              placeholder="Repository name"
              disabled={pending}
              {...{ 'data-testid': 'platform-admin-desktop-team-manual-repo' }}
            />
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={addManualRepo}
              disabled={pending || !manualRepo.trim()}
              {...{ 'data-testid': 'platform-admin-desktop-team-add-repo' }}
            >
              Add repository
            </button>
          </div>
          {selectedRepos.length > 0 && (
            <div className={styles.userAccessList} role="list" aria-label="Selected repositories">
              {selectedRepos.map((repo) => (
                <article key={repo} className={styles.requestCard} role="listitem">
                  <span>{repo}</span>
                  <div className={styles.userAccessRowActions}>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      disabled={pending}
                      aria-label={`Remove ${repo}`}
                      onClick={() => toggleRepo(repo, false)}
                      {...{ 'data-testid': `platform-admin-desktop-team-remove-repo-${repo}` }}
                    >
                      Remove
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {repoError && <p className={styles.fieldError}>{repoError}</p>}
        </div>

        <label className={styles.label} htmlFor="desktop-team-enabled">
          <input
            id="desktop-team-enabled"
            type="checkbox"
            disabled={pending}
            {...register('enabled')}
            {...{ 'data-testid': 'platform-admin-desktop-team-enabled' }}
          />{' '}
          Enabled for desktop users
        </label>

        <div className={styles.formActions}>
          <button
            type="submit"
            className={styles.primaryButton}
            disabled={pending}
            {...{ 'data-testid': 'platform-admin-desktop-teams-save' }}
          >
            {pending
              ? 'Saving…'
              : editingId
                ? 'Save changes'
                : 'Create team bundle'}
          </button>
          {editingId && (
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={cancelEdit}
              disabled={pending}
              {...{ 'data-testid': 'platform-admin-desktop-teams-cancel-edit' }}
            >
              Cancel edit
            </button>
          )}
        </div>
        {statusMessage && <p className={styles.success} role="status">{statusMessage}</p>}
      </form>

      {listQuery.isLoading ? (
        <p className={styles.muted}>Loading desktop teams…</p>
      ) : bundles.length === 0 ? (
        <p className={styles.muted}>No desktop team bundles yet. Create the first bundle above.</p>
      ) : (
        <div className={styles.userAccessList} role="list" aria-label="Desktop team bundles">
          {bundles.map((bundle) => (
            <article
              key={bundle.id}
              className={styles.requestCard}
              role="listitem"
              {...{ 'data-testid': `platform-admin-desktop-team-row-${bundle.id}` }}
            >
              <div>
                <h3 className={styles.cardTitle}>{bundle.displayName}</h3>
                <p className={styles.muted}>
                  ADO: {bundle.adoOrg} / {bundle.adoProject}
                  {bundle.apexProject ? ` · Apex: ${bundle.apexProject}` : ''}
                </p>
                <p className={styles.muted}>
                  {bundle.repositories.length} repositories ·{' '}
                  {bundle.enabled ? 'Enabled' : 'Disabled'}
                </p>
                <p className={styles.muted}>{bundle.repositories.join(', ')}</p>
              </div>
              <div className={styles.userAccessRowActions}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={pending}
                  aria-label={`Edit ${bundle.displayName}`}
                  onClick={() => startEdit(bundle)}
                  {...{ 'data-testid': `platform-admin-desktop-team-edit-${bundle.id}` }}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={pending}
                  aria-label={`Remove ${bundle.displayName}`}
                  onClick={() => setDeleteTarget(bundle)}
                  {...{ 'data-testid': `platform-admin-desktop-team-remove-${bundle.id}` }}
                >
                  Remove
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {deleteTarget && (
        <ConfirmDeleteModal
          {...{ 'data-testid': 'platform-admin-desktop-teams-delete-modal' }}
          title="Remove desktop team bundle"
          itemName={deleteTarget.displayName}
          description="Desktop users in this team will fall back to every repository in the ADO project. Remove"
          isPending={removeBundle.isPending}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            void removeBundle
              .mutateAsync({ id: deleteTarget.id })
              .then(() => {
                if (editingId === deleteTarget.id) cancelEdit();
                setDeleteTarget(null);
              })
              .catch(() => {
                // The mutation error is shown above the form.
              });
          }}
        />
      )}
    </section>
  );
};
