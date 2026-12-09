/**
 * Signed tokens for the Approve and Reject buttons on a Playbook approval card in Teams
 * (Part 4 item #4).
 *
 * A token names one gate and one decision. The bot signs it with `PLAYBOOK_CARD_SIGNING_SECRET`.
 * The server checks the signature and the expiry before it records anything. The decision inside
 * the token is the only decision the server acts on, so a button cannot change its own verb.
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
}

/** The body Teams sends when a card button is pressed. */
export interface GateCardSubmitValue {
  verb: 'playbook_gate_decide';
  token: string;
  decisionNote?: unknown;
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
  const secret = signingSecret();
  if (!secret) return null;
  const expiresAt = (input.now ?? Date.now()) + TOKEN_TTL_MS;
  const base = { project: input.project, runId: input.runId, stepRunId: input.stepRunId, expiresAt };
  return {
    approved: issue({ ...base, decision: 'approved' }, secret),
    rejected: issue({ ...base, decision: 'rejected' }, secret),
  };
}

function isClaims(value: unknown): value is GateCardClaims {
  if (typeof value !== 'object' || value === null) return false;
  const claims = value as Record<string, unknown>;
  return typeof claims.project === 'string'
    && typeof claims.runId === 'string'
    && typeof claims.stepRunId === 'string'
    && typeof claims.expiresAt === 'number'
    && DECISIONS.includes(claims.decision as GateCardDecision);
}

/** Checks the signature and expiry, then returns what the token names. Throws `GateCardTokenError`. */
export function verifyGateCardToken(token: string, now = Date.now()): GateCardClaims {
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

export function isGateCardSubmitValue(value: unknown): value is GateCardSubmitValue {
  return typeof value === 'object'
    && value !== null
    && (value as { verb?: unknown }).verb === 'playbook_gate_decide'
    && typeof (value as { token?: unknown }).token === 'string';
}
