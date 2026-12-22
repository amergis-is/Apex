/**
 * Request a Product (V1) — evaluation output and file context labels.
 * The evaluation fields match .cursor/skills/product-intake-evaluation/SKILL.md.
 * Spec: design-docs/request-a-product.md (EVAL-01, EVAL-02).
 */
import { z } from 'zod';
import type { DecisionDocument } from './intakeDecisionPreview';
import type { ProposalRecommendation } from './productRequestProposal';

export const EVALUATION_CONFIDENCE = ['low', 'medium', 'high'] as const;
export const EVALUATION_TECH_VELOCITY = ['stable', 'moderate', 'frontier'] as const;
export const EVALUATION_NATIVE_BENEFIT = ['low', 'medium', 'high'] as const;
export const EVALUATION_AUDIENCE = ['internal', 'external', 'mixed'] as const;
export const EVALUATION_PRIORITY = ['low', 'medium', 'high', 'critical'] as const;
export const EVALUATION_RISK = ['low', 'medium', 'high'] as const;
export const EVALUATION_DELIVERY_APPROACH = ['full-code', 'low-code-config', 'rent-and-wrap', 'handoff-specialist'] as const;
export const EVALUATION_LANES = [
  'greenfield-prototype',
  'fix-existing',
  'committed-product',
  'low-code-solution',
  'platform-feature',
  'none',
] as const;
export const EVALUATION_HOSTING = [
  'apex-managed-aws',
  'azure-existing',
  'vendor-hosted',
  'client-or-onprem',
  'undecided',
] as const;

export const MAX_COVERAGE_REQUIREMENTS = 24;

const requirementSource = z.object({
  attachmentId: z.string(),
  page: z.number().nullable(),
  sheet: z.string().optional(),
  quote: z.string(),
});

export const requirementCoverage = z.object({
  requirement: z.string().trim().min(1),
  phase: z.string().trim().min(1),
  gap: z.string(),
  acceptance: z.string().optional(),
  source: requirementSource.optional(),
  priority: z.string().optional(),
  solution: z.string().optional(),
});
export type RequirementCoverage = z.infer<typeof requirementCoverage>;

/** Leave previous comparisons stored, but only their requirement and source are useful as a roadmap fallback. */
export const legacyRequirementsScorecard = z.object({
  rows: z.array(z.object({ requirement: z.string().trim().min(1), source: requirementSource })).max(MAX_COVERAGE_REQUIREMENTS),
});

/** Admin-only assessment. Apex supplies quotes and page numbers from the approved passages. */
export interface ProductAssessment {
  businessCase: string;
  requirements: string[];
  /** Private design detail for complex proposals. These are not part of a sent version. */
  architecture?: Array<{ from: string; flow: string; to: string }>;
  coverage?: RequirementCoverage[];
  technicalApproach: string;
  alternatives: string;
  deliveryPlan: string;
  financialAnalysis: string;
  risks: string[];
  assumptions: string[];
  evidence: Array<{ attachmentId: string; page: number | null; quote: string; finding: string; passageId?: string; sheet?: string }>;
  /** Only present when a document or finding needs manual review. */
  citationReview?: {
    uncitedAttachmentIds: string[];
    unsupportedFindings: string[];
    malformedCount: number;
  };
}

export interface IntakeEvaluation {
  /** Absent on older runs. */
  assessment?: ProductAssessment;
  requirementsScorecard?: z.infer<typeof legacyRequirementsScorecard>;
  /** Optional ordering of known decision blocks, never markup. */
  canvasLayout?: DecisionDocument['layout'];
  /** Short admin-only decision support. Never required to recover an assessment. */
  decision?: {
    nextStep: string;
    internalChecks: string[];
    options: Array<{ name: string; benefit: string; tradeoff: string }>;
  };
  verdict: ProposalRecommendation;
  confidence: (typeof EVALUATION_CONFIDENCE)[number];
  techVelocity: (typeof EVALUATION_TECH_VELOCITY)[number];
  nativeBenefit: (typeof EVALUATION_NATIVE_BENEFIT)[number];
  audience: (typeof EVALUATION_AUDIENCE)[number];
  dataLeavesTenant: boolean;
  priority: (typeof EVALUATION_PRIORITY)[number];
  risk: (typeof EVALUATION_RISK)[number];
  deliveryApproach: (typeof EVALUATION_DELIVERY_APPROACH)[number];
  recommendedLane: (typeof EVALUATION_LANES)[number];
  recommendedTooling: string[];
  hostingRecommendation: (typeof EVALUATION_HOSTING)[number];
  operationalOwner: string;
  reuseOpportunity: string;
  entersInterviewFlow: boolean;
  buildBuyRentSummary: string;
  rationale: string;
  existingOverlap: string;
  clarifyingQuestions: string[];
}

/** Why a file did not reach the AI. The file stays available to reviewers. */
export const FILE_OMISSION_REASONS = [
  'human-review-only',
  'file-text-not-approved',
  'ai-not-allowed',
  'unreadable',
  'no-text',
  'context-limit',
] as const;
export type FileOmissionReason = (typeof FILE_OMISSION_REASONS)[number];

export const FILE_OMISSION_TEXT: Readonly<Record<FileOmissionReason, string>> = {
  'human-review-only': 'This file type is for human review only.',
  'file-text-not-approved': 'This evaluation did not include attachment text.',
  'ai-not-allowed': 'The data sensitivity of this request does not allow AI processing.',
  unreadable: 'The text could not be read from this file.',
  'no-text': 'The file has no readable text.',
  'context-limit': 'The AI context limit was reached before this file.',
};

export interface WorkbookScore {
  sheet: string;
  label: string;
  rows: number;
  earned: number;
  possible: number;
  percent: number;
}

export type FileContextLabel =
  | { attachmentId: string; fileName: string; status: 'included'; truncated: boolean; scores?: WorkbookScore[] }
  | { attachmentId: string; fileName: string; status: 'omitted'; reason: FileOmissionReason };

export const EVALUATION_ERROR_CATEGORIES = ['ai-not-allowed', 'dispatch-failed', 'run-failed', 'invalid-output'] as const;
export type EvaluationErrorCategory = (typeof EVALUATION_ERROR_CATEGORIES)[number];
