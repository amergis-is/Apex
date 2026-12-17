/**
 * Signed tokens for the buttons on a Playbook card in Teams (Part 4 item #4).
 *
 * Two kinds of card use these tokens:
 * - An approval gate card. Its Approve and Reject buttons decide the gate.
 * - An interactive Agent task card. Its Accept and Send back buttons decide the proposal.
 *
 * A token names one step and one decision. The bot signs it with `PLAYBOOK_CARD_SIGNING_SECRET`.
 * The server checks the signature and the expiry before it records anything. The decision inside
 * the token is the only decision the server acts on, so a button cannot change its own verb.
 * A `kind` claim keeps the two kinds apart. A gate token is refused on a proposal, and the reverse.
 *
 * This module holds no database code. The gate adapter imports it, so it must not import back.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export type GateCardDecision = 'approved' | 'rejected';
export type GateCardTokens = Record<GateCardDecision, string>;

export interface GateCardClaims {
  project: string;
  runId: string;
  stepRunId: string;
  decision: GateCardDecision;
  /** Epoch milliseconds. A token past this time is refused. */
  expiresAt: number;
  /** Set to 'proposal' on an interactive Agent task card. Absent on an approval gate card. */
  kind?: 'proposal';
}

/** The body Teams sends when an approval card button is pressed. */
export interface GateCardSubmitValue {
  verb: 'playbook_gate_decide';
  token: string;
  decisionNote?: unknown;
}

/** The body Teams sends when a proposal card button is pressed. */
export interface ProposalCardSubmitValue {
  verb: 'playbook_proposal_decide';
  token: string;
  decision?: unknown;
  feedback?: unknown;
}

const MIN_SECRET_LENGTH = 16;
const TOKEN_TTL_MS = 72 * 60 * 60 * 1000;
const DECISIONS: readonly GateCardDecision[] = ['approved', 'rejected'];

export class GateCardTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GateCardTokenError';
  }
}

function signingSecret(): string | null {
  const secret = process.env.PLAYBOOK_CARD_SIGNING_SECRET;
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : null;
}

function sign(payload: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(payload).digest();
}

function issue(claims: GateCardClaims, secret: string): string {
  const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  return `${payload}.${sign(payload, secret).toString('base64url')}`;
}

function buildTokens(
  input: { project: string; runId: string; stepRunId: string; now?: number },
  kind: GateCardClaims['kind'],
): GateCardTokens | null {
  const secret = signingSecret();
  if (!secret) return null;
  const expiresAt = (input.now ?? Date.now()) + TOKEN_TTL_MS;
  const base = {
    project: input.project,
    runId: input.runId,
    stepRunId: input.stepRunId,
    expiresAt,
    ...(kind ? { kind } : {}),
  };
  return {
    approved: issue({ ...base, decision: 'approved' }, secret),
    rejected: issue({ ...base, decision: 'rejected' }, secret),
  };
}

/**
 * Returns a token for each button, or null when no signing secret is set. A null result means the
 * card goes out with no buttons, and the approver uses the run console instead.
 */
export function buildGateCardTokens(input: {
  project: string;
  runId: string;
  stepRunId: string;
  now?: number;
}): GateCardTokens | null {
  return buildTokens(input, undefined);
}

/** Tokens for the Accept and Send back buttons on an interactive Agent task proposal. */
export function buildProposalCardTokens(input: {
  project: string;
  runId: string;
  stepRunId: string;
  now?: number;
}): GateCardTokens | null {
  return buildTokens(input, 'proposal');
}

function isClaims(value: unknown): value is GateCardClaims {
  if (typeof value !== 'object' || value === null) return false;
  const claims = value as Record<string, unknown>;
  return typeof claims.project === 'string'
    && typeof claims.runId === 'string'
    && typeof claims.stepRunId === 'string'
    && typeof claims.expiresAt === 'number'
    && DECISIONS.includes(claims.decision as GateCardDecision)
    && (claims.kind === undefined || claims.kind === 'proposal');
}

/** Checks the signature, the claim shape, and the expiry. Any kind passes here. */
function verifySignedToken(token: string, now: number): GateCardClaims {
  const secret = signingSecret();
  if (!secret) throw new GateCardTokenError('Approval buttons are turned off on this server.');

  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new GateCardTokenError('This button is not valid.');
  }
  const expected = sign(parts[0], secret);
  const given = Buffer.from(parts[1], 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new GateCardTokenError('This button is not valid.');
  }

  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    throw new GateCardTokenError('This button is not valid.');
  }
  if (!isClaims(claims)) throw new GateCardTokenError('This button is not valid.');
  if (claims.expiresAt <= now) throw new GateCardTokenError('This button has expired. Use the run console.');
  return claims;
}

/** Verifies an approval gate token. Throws `GateCardTokenError`, including for a proposal token. */
export function verifyGateCardToken(token: string, now = Date.now()): GateCardClaims {
  const claims = verifySignedToken(token, now);
  if (claims.kind === 'proposal') throw new GateCardTokenError('This button is not valid.');
  return claims;
}

/** Verifies a proposal token. Throws `GateCardTokenError`, including for an approval gate token. */
export function verifyProposalCardToken(token: string, now = Date.now()): GateCardClaims {
  const claims = verifySignedToken(token, now);
  if (claims.kind !== 'proposal') throw new GateCardTokenError('This button is not valid.');
  return claims;
}

export function isGateCardSubmitValue(value: unknown): value is GateCardSubmitValue {
  return typeof value === 'object'
    && value !== null
    && (value as { verb?: unknown }).verb === 'playbook_gate_decide'
    && typeof (value as { token?: unknown }).token === 'string';
}

export function isProposalCardSubmitValue(value: unknown): value is ProposalCardSubmitValue {
  return typeof value === 'object'
    && value !== null
    && (value as { verb?: unknown }).verb === 'playbook_proposal_decide'
    && typeof (value as { token?: unknown }).token === 'string';
}
