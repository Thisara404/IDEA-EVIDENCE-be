export interface ScorecardParam {
  id: string;
  label: string;
  max: number;
  score: number;
  verified: boolean;
}

export interface ScorecardDimension {
  key: 'problem' | 'market' | 'readiness' | 'monetization' | 'founder';
  short: string;
  name: string;
  objective: string;
  max: number;
  params: ScorecardParam[];
}

export type ScorecardStateMap = Record<
  string,
  Record<string, { score: number; verified: boolean }>
>;

export interface ComputedDimension extends ScorecardDimension {
  score: number;
  verified: number;
  percent: number;
  verifiedPercent: number;
}

export interface ComputedScorecard {
  totalPercent: number;
  verifiedPercent: number;
  selfAssessedPercent: number;
  dimensions: ComputedDimension[];
  weakestDim: ComputedDimension;
  bestBooster: {
    dimKey: string;
    dimShort: string;
    paramId: string;
    paramLabel: string;
    currentScore: number;
    maxScore: number;
    upsidePercent: number;
  };
}

export const SCORECARD_DEFINITIONS: ScorecardDimension[] = [
  {
    key: 'problem',
    short: 'Problem',
    name: '1. Concept & Core Problem Understanding',
    objective: 'Does the idea solve a meaningful, painful, repeatable problem?',
    max: 25,
    params: [
      { id: 'pain', label: 'Pain Intensity', max: 6, score: 5, verified: false },
      { id: 'freq', label: 'Problem Frequency', max: 5, score: 4, verified: false },
      { id: 'workarounds', label: 'Current Workarounds', max: 4, score: 3, verified: false },
      { id: 'clarity', label: 'Clarity of Idea', max: 5, score: 4, verified: false },
      { id: 'whynow', label: '"Why Now" Factor', max: 5, score: 3, verified: false },
    ],
  },
  {
    key: 'market',
    short: 'Market',
    name: '2. Market & Audience Fit',
    objective:
      'Can you clearly identify, understand, and potentially reach your early adopters?',
    max: 25,
    params: [
      { id: 'niche', label: 'Defined Audience Niche', max: 5, score: 4, verified: false },
      { id: 'emotion', label: 'Emotional Connection', max: 5, score: 4, verified: false },
      { id: 'behavior', label: 'Observable Online Behavior', max: 5, score: 3, verified: false },
      { id: 'channels', label: 'Communities & Channels', max: 5, score: 3, verified: false },
      { id: 'signals', label: 'Audience Signal Strength', max: 5, score: 2, verified: false },
    ],
  },
  {
    key: 'readiness',
    short: 'Readiness',
    name: '3. Validation Readiness',
    objective:
      'Are you positioned to validate interest without building a full MVP?',
    max: 15,
    params: [
      { id: 'landing', label: 'Landing Page Clarity', max: 5, score: 2, verified: false },
      {
        id: 'waitlist',
        label: 'Waitlist / Email Signup Response',
        max: 5,
        score: 1,
        verified: false,
      },
      { id: 'other_sig', label: 'Other Signal Evidence', max: 5, score: 3, verified: false },
    ],
  },
  {
    key: 'monetization',
    short: 'Monetization',
    name: '4. Monetization Clarity & Business Model',
    objective: 'Can this idea make money realistically and sustainably?',
    max: 20,
    params: [
      { id: 'model', label: 'Model Match', max: 5, score: 4, verified: false },
      { id: 'v2p', label: 'Value-to-Pay Match', max: 5, score: 2, verified: false },
      {
        id: 'mon_chan',
        label: 'Monetization Channel Feasibility',
        max: 5,
        score: 4,
        verified: false,
      },
      { id: 'pricing', label: 'Pricing Strategy Logic', max: 5, score: 3, verified: false },
    ],
  },
  {
    key: 'founder',
    short: 'Founder Fit',
    name: '5. Founder Fit & Strategic Advantage',
    objective:
      'Are you the right person to build this, and do you have an edge?',
    max: 15,
    params: [
      { id: 'skills', label: 'Skills / Experience Fit', max: 5, score: 4, verified: false },
      {
        id: 'obsession',
        label: 'Personal Obsession / Insight',
        max: 5,
        score: 5,
        verified: false,
      },
      { id: 'diff', label: 'Sustainable Differentiator', max: 5, score: 4, verified: false },
    ],
  },
];

export const SCORE_BENCHMARKS = {
  airbnb: {
    id: 'airbnb',
    name: 'Airbnb (2008)',
    totalPercent: 94,
    dims: { problem: 24, market: 24, readiness: 14, monetization: 18, founder: 14 },
  },
  uber: {
    id: 'uber',
    name: 'Uber (2009)',
    totalPercent: 99,
    dims: { problem: 24, market: 25, readiness: 15, monetization: 20, founder: 15 },
  },
  canva: {
    id: 'canva',
    name: 'Canva (2012)',
    totalPercent: 100,
    dims: { problem: 25, market: 25, readiness: 15, monetization: 20, founder: 15 },
  },
} as const;

/** IdeaEvidence Framework final scoring grid (mirrors getVerdict in the frontend score-utils). */
export function getClarityVerdict(totalPercent: number): string {
  const s = Math.max(0, Math.min(100, Math.round(totalPercent || 0)));
  if (s >= 85) return 'Green Light';
  if (s >= 70) return 'High Potential';
  if (s >= 50) return 'Refine & Explore';
  return 'Rework Required';
}

export function createDefaultScorecardMap(): ScorecardStateMap {
  const map: ScorecardStateMap = {};
  for (const dim of SCORECARD_DEFINITIONS) {
    map[dim.key] = {};
    for (const param of dim.params) {
      map[dim.key][param.id] = {
        score: param.score,
        verified: param.verified,
      };
    }
  }
  return map;
}

export function computeProjectScorecard(
  rawState?: ScorecardStateMap | null,
): ComputedScorecard {
  const state = rawState || {};
  let totalPercent = 0;
  let verifiedPercent = 0;

  const dimensions: ComputedDimension[] = SCORECARD_DEFINITIONS.map((dim) => {
    const dimState = state[dim.key] || {};
    let dimScore = 0;
    let dimVerified = 0;

    const params: ScorecardParam[] = dim.params.map((p) => {
      const saved = dimState[p.id];
      const score =
        saved && typeof saved.score === 'number'
          ? Math.max(0, Math.min(p.max, Math.round(saved.score)))
          : p.score;
      const verified =
        saved && typeof saved.verified === 'boolean'
          ? saved.verified
          : p.verified;

      dimScore += score;
      if (verified) dimVerified += score;
      return { ...p, score, verified };
    });

    totalPercent += dimScore;
    verifiedPercent += dimVerified;

    return {
      ...dim,
      params,
      score: dimScore,
      verified: dimVerified,
      percent: Math.round((dimScore / dim.max) * 100),
      verifiedPercent: Math.round((dimVerified / dim.max) * 100),
    };
  });

  const selfAssessedPercent = Math.max(0, totalPercent - verifiedPercent);
  const weakestDim = [...dimensions].sort((a, b) => a.percent - b.percent)[0];

  // Pick the unverified / low-scoring parameter with highest % upside
  let bestBooster = {
    dimKey: dimensions[0].key,
    dimShort: dimensions[0].short,
    paramId: dimensions[0].params[0].id,
    paramLabel: dimensions[0].params[0].label,
    currentScore: dimensions[0].params[0].score,
    maxScore: dimensions[0].params[0].max,
    upsidePercent: 0,
  };

  for (const dim of dimensions) {
    for (const p of dim.params) {
      const upside = p.max - p.score;
      const weightedUpside = !p.verified ? upside * 1.2 : upside;
      const bestWeighted = bestBooster.upsidePercent;
      if (
        upside > 0 &&
        (bestBooster.upsidePercent === 0 || weightedUpside > bestWeighted)
      ) {
        bestBooster = {
          dimKey: dim.key,
          dimShort: dim.short,
          paramId: p.id,
          paramLabel: p.label,
          currentScore: p.score,
          maxScore: p.max,
          upsidePercent: upside,
        };
      }
    }
  }

  return {
    totalPercent: Math.min(100, Math.max(0, totalPercent)),
    verifiedPercent: Math.min(100, Math.max(0, verifiedPercent)),
    selfAssessedPercent: Math.min(100, Math.max(0, selfAssessedPercent)),
    dimensions,
    weakestDim,
    bestBooster,
  };
}
