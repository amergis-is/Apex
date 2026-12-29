/**
 * Part 4 item #4: signed Approve and Reject tokens for a Teams approval card.
 */
const SECRET = 'card-test-secret-0123456789';
const NOW = Date.parse('2026-12-09T12:00:00.000Z');

const ORIGINAL_SECRET = process.env.PLAYBOOK_CARD_SIGNING_SECRET;

beforeEach(() => {
  process.env.PLAYBOOK_CARD_SIGNING_SECRET = SECRET;
});

afterAll(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.PLAYBOOK_CARD_SIGNING_SECRET;
  else process.env.PLAYBOOK_CARD_SIGNING_SECRET = ORIGINAL_SECRET;
});

import {
  buildGateCardTokens,
  GateCardTokenError,
  isGateCardSubmitValue,
  verifyGateCardToken,
} from '../services/playbookGateCardToken';

const GATE = { project: 'Apex', runId: 'run-1', stepRunId: 'step-run-1' };

describe('buildGateCardTokens', () => {
  it('returns no tokens when no signing secret is set', () => {
    delete process.env.PLAYBOOK_CARD_SIGNING_SECRET;

    expect(buildGateCardTokens({ ...GATE, now: NOW })).toBeNull();
  });

  it('returns no tokens when the secret is shorter than 16 characters', () => {
    process.env.PLAYBOOK_CARD_SIGNING_SECRET = 'too-short';

    expect(buildGateCardTokens({ ...GATE, now: NOW })).toBeNull();
  });

  it('issues one token per decision, and each token names only its own decision', () => {
    const tokens = buildGateCardTokens({ ...GATE, now: NOW });
    expect(tokens).not.toBeNull();

    expect(verifyGateCardToken(tokens!.approved, NOW)).toMatchObject({ ...GATE, decision: 'approved' });
    expect(verifyGateCardToken(tokens!.rejected, NOW)).toMatchObject({ ...GATE, decision: 'rejected' });
  });
});

describe('verifyGateCardToken', () => {
  it('refuses a token whose payload was changed after signing', () => {
    const { approved } = buildGateCardTokens({ ...GATE, now: NOW })!;
    const [, signature] = approved.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({ ...GATE, decision: 'approved', expiresAt: NOW + 1000, project: 'Other' }),
      'utf8',
    ).toString('base64url');

    expect(() => verifyGateCardToken(`${forgedPayload}.${signature}`, NOW)).toThrow(GateCardTokenError);
  });

  it('refuses a token signed with a different secret', () => {
    const { approved } = buildGateCardTokens({ ...GATE, now: NOW })!;
    process.env.PLAYBOOK_CARD_SIGNING_SECRET = 'a-different-secret-9876543210';

    expect(() => verifyGateCardToken(approved, NOW)).toThrow(/not valid/);
  });

  it('refuses a token past its expiry', () => {
    const { approved } = buildGateCardTokens({ ...GATE, now: NOW })!;
    const later = NOW + 73 * 60 * 60 * 1000;

    expect(() => verifyGateCardToken(approved, later)).toThrow(/expired/);
  });

  it('refuses a malformed token without throwing anything but GateCardTokenError', () => {
    expect(() => verifyGateCardToken('not-a-token', NOW)).toThrow(GateCardTokenError);
    expect(() => verifyGateCardToken('a.b.c', NOW)).toThrow(GateCardTokenError);
  });

  it('refuses every token when signing is turned off', () => {
    const { approved } = buildGateCardTokens({ ...GATE, now: NOW })!;
    delete process.env.PLAYBOOK_CARD_SIGNING_SECRET;

    expect(() => verifyGateCardToken(approved, NOW)).toThrow(/turned off/);
  });
});

describe('isGateCardSubmitValue', () => {
  it('accepts a gate decide value with a token', () => {
    expect(isGateCardSubmitValue({ verb: 'playbook_gate_decide', token: 'x.y' })).toBe(true);
  });

  it.each([
    ['null', null],
    ['another verb', { verb: 'something_else', token: 'x.y' }],
    ['no token', { verb: 'playbook_gate_decide' }],
  ])('rejects %s', (_label, value) => {
    expect(isGateCardSubmitValue(value)).toBe(false);
  });
});
