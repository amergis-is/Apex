import type { RequirementCoverage } from '../../../shared/types/productRequestEvaluation';
import type { ProductProposalContent } from '../../../shared/types/productRequestProposal';
import { validRoadmap } from '../../../shared/utils/deliveryPlan';
import { decisionSourceLabel } from '../../../shared/utils/intakeDecision';
import type { AdminRequestView, EvaluationRunView } from '../../hooks/useProductRequestAdmin';
import styles from './DecisionStudio.module.css';

type RoadmapRow = Omit<RequirementCoverage, 'source'> & {
  source?: { label: string; quote: string };
};

/** Use the saved plan's phase names when available. Older runs can still show their cited requirements. */
export function requirementsRoadmap(data: AdminRequestView, run?: EvaluationRunView, draft?: ProductProposalContent | null) {
  const evaluation = run?.result?.evaluation;
  const approvedFiles = new Map((data.fileTextApproved ? run?.fileContext ?? [] : []).flatMap((file) =>
    file.status === 'included' && data.attachments.some(({ id }) => id === file.attachmentId)
      ? [[file.attachmentId, file.fileName] as const] : [],
  ));
  const keyOf = (requirement: string) => requirement.trim().toLowerCase();
  const legacyRows = evaluation?.requirementsScorecard?.rows ?? [];
  const legacySources = new Map(legacyRows.map(({ requirement, source }) => [keyOf(requirement), source]));
  const coverage = evaluation?.assessment?.coverage ?? [];
  const assigned = new Set(coverage.map(({ requirement }) => keyOf(requirement)));
  const rows: RequirementCoverage[] = [
    ...coverage,
    ...legacyRows.filter(({ requirement }) => !assigned.has(keyOf(requirement))).map(({ requirement, source }) => ({
      requirement, source, phase: 'Not yet assigned', gap: '',
    })),
  ];
  const assessed = new Map<string, RoadmapRow>();
  for (const { source: citedSource, ...row } of rows) {
    const key = keyOf(row.requirement);
    const source = citedSource ?? legacySources.get(key);
    const file = source && approvedFiles.get(source.attachmentId);
    if (source && !file) continue;
    assessed.set(key, {
      ...row,
      source: source && file ? {
        label: decisionSourceLabel(file, source.page, source.sheet), quote: source.quote,
      } : undefined,
    });
  }
  const plan = draft?.delivery && validRoadmap(draft.delivery, draft.phases) ? draft.delivery : undefined;
  const planned = new Map<string, RoadmapRow>();
  for (const row of plan?.coverage ?? []) {
    const key = keyOf(row.requirement);
    planned.set(key, { ...assessed.get(key), ...row });
  }
  const groups = new Map<string, RoadmapRow[]>();
  // Use draft phase order when it exists; otherwise use the order in the assessment.
  for (const stage of plan?.stages ?? []) groups.set(stage.phase, []);
  for (const [key, row] of assessed) if (!planned.has(key)) planned.set(key, row);
  for (const row of planned.values()) {
    const rows = groups.get(row.phase) ?? [];
    rows.push(row);
    groups.set(row.phase, rows);
  }
  // Keep planned phases with no mapped requirements, such as vendor selection, so the sequence stays complete.
  return [...groups];
}

export function RequirementsRoadmap({ groups }: { groups: ReturnType<typeof requirementsRoadmap> }) {
  const count = groups.reduce((sum, [, rows]) => sum + rows.length, 0);
  if (!count) return null;
  return (
    <details className={styles.source} data-testid="decision-requirements-roadmap">
      <summary>Requirements roadmap ({count})</summary>
      <p>Review the proposed phases and checks before committing to delivery.</p>
      {groups.map(([phase, rows]) => (
        <div key={phase} className={styles.roadmapPhase}>
          <h4>{phase}</h4>
          {rows.length ? <ul>
            {rows.map((row) => (
              <li key={row.requirement}>
                <strong>{row.requirement}</strong>
                {row.acceptance && <p>Done when: {row.acceptance}</p>}
                {row.gap && <p>Open item: {row.gap}</p>}
                {row.source && (
                  <details>
                    <summary>{row.source.label}</summary>
                    <blockquote>{row.source.quote}</blockquote>
                  </details>
                )}
              </li>
            ))}
          </ul> : <p>No requirements mapped yet.</p>}
        </div>
      ))}
    </details>
  );
}
