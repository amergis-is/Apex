/**
 * Part 4 item #4, Teams proposal cards: the token kinds stay apart.
 * A gate token must not decide a proposal, and a proposal token must not decide a gate.
 */
import {
  buildGateCardTokens,
  buildProposalCardTokens,
  GateCardTokenError,
  isProposalCardSubmitValue,
  verifyGateCardToken,
  verifyProposalCardToken,
} from '../services/playbookGateCardToken';

const SECRET = 'proposal-token-secret-0123456789';
const NOW = Date.parse('2026-12-09T12:00:00.000Z');
const SCOPE = { project: 'Apex', runId: 'run-1', stepRunId: 'step-run-1', now: NOW };
const ORIGINAL_SECRET = process.env.PLAYBOOK_CARD_SIGNING_SECRET;

beforeAll(() => {
  process.env.PLAYBOOK_CARD_SIGNING_SECRET = SECRET;
});

afterAll(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.PLAYBOOK_CARD_SIGNING_SECRET;
  else process.env.PLAYBOOK_CARD_SIGNING_SECRET = ORIGINAL_SECRET;
});

describe('proposal tokens', () => {
  it('verify as a proposal and name the decision the button carries', () => {
    const tokens = buildProposalCardTokens(SCOPE)!;

    expect(verifyProposalCardToken(tokens.approved, NOW)).toMatchObject({
      runId: 'run-1',
      stepRunId: 'step-run-1',
      decision: 'approved',
      kind: 'proposal',
    });
    expect(verifyProposalCardToken(tokens.rejected, NOW).decision).toBe('rejected');
  });

  it('are refused by the approval gate verifier', () => {
    const tokens = buildProposalCardTokens(SCOPE)!;

    expect(() => verifyGateCardToken(tokens.approved, NOW)).toThrow(GateCardTokenError);
  });

  it('refuse an approval gate token from the proposal verifier', () => {
    const gate = buildGateCardTokens(SCOPE)!;

    expect(() => verifyProposalCardToken(gate.approved, NOW)).toThrow(GateCardTokenError);
  });

  it('still verify an approval gate token as a gate, with no kind claim', () => {
    const gate = buildGateCardTokens(SCOPE)!;

    const claims = verifyGateCardToken(gate.rejected, NOW);
    expect(claims.decision).toBe('rejected');
    expect(claims.kind).toBeUndefined();
  });

  it('refuse an expired proposal token', () => {
    const tokens = buildProposalCardTokens(SCOPE)!;
    const later = NOW + 73 * 60 * 60 * 1000;

    expect(() => verifyProposalCardToken(tokens.approved, later)).toThrow(/expired/);
  });

  it('refuse a tampered proposal token', () => {
    const tokens = buildProposalCardTokens(SCOPE)!;
    const [, signature] = tokens.approved.split('.');
    // A new payload under the old signature must fail the HMAC check.
    const forged = Buffer.from(JSON.stringify({
      project: 'Apex', runId: 'run-1', stepRunId: 'step-run-1', decision: 'approved',
      expiresAt: NOW + 1000 * 60 * 60, kind: 'proposal', extra: 'changed',
    })).toString('base64url');

    expect(() => verifyProposalCardToken(`${forged}.${signature}`, NOW)).toThrow(GateCardTokenError);
  });

  it('return no tokens when the signing secret is unset', () => {
    delete process.env.PLAYBOOK_CARD_SIGNING_SECRET;
    try {
      expect(buildProposalCardTokens(SCOPE)).toBeNull();
    } finally {
      process.env.PLAYBOOK_CARD_SIGNING_SECRET = SECRET;
    }
  });
});

describe('isProposalCardSubmitValue', () => {
  it('accepts a proposal button press with a token', () => {
    expect(isProposalCardSubmitValue({ verb: 'playbook_proposal_decide', token: 'a.b' })).toBe(true);
  });

  it('refuses a gate button press and a press with no token', () => {
    expect(isProposalCardSubmitValue({ verb: 'playbook_gate_decide', token: 'a.b' })).toBe(false);
    expect(isProposalCardSubmitValue({ verb: 'playbook_proposal_decide' })).toBe(false);
  });
});
