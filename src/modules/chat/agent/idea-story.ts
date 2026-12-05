import { BadRequestException } from '@nestjs/common';
import {
  BusinessCategory,
  DevelopmentStage,
  IdeaDraft,
  IdeaStoryChecklistItem,
} from '../../../schemas';
import {
  computeProjectScorecard,
  getClarityVerdict,
  SCORECARD_DEFINITIONS,
  ScorecardStateMap,
} from '../../projects/scorecard-defaults';

/**
 * The facts the coach collects to complete a founder's idea story in chat. Required facts
 * mirror what the Idea Assessment gathers; optional ones sharpen the IdeaEvidence Framework score.
 */
export interface IdeaFactDefinition {
  key: string;
  label: string;
  required: boolean;
  /** What to capture, for the tool schema and the system prompt. */
  hint: string;
}

export const IDEA_FACTS: IdeaFactDefinition[] = [
  { key: 'idea', label: 'The idea', required: true, hint: 'What the product or service is, in one or two sentences.' },
  { key: 'targetCustomer', label: 'Target customer', required: true, hint: 'Who exactly has the problem (a narrow persona, not "everyone").' },
  { key: 'problem', label: 'Problem & trigger', required: true, hint: 'The painful moment and what triggers the need.' },
  { key: 'currentAlternatives', label: 'Current alternatives', required: true, hint: 'How they cope today: tools, workarounds, competitors, or nothing.' },
  { key: 'stage', label: 'Progress so far', required: true, hint: 'Just an idea, some research, a prototype/MVP, or a live product with users.' },
  { key: 'businessModel', label: 'Business model', required: true, hint: 'Who pays and how (subscription, per order, commission, ads...).' },
  { key: 'founderFit', label: 'Founder fit', required: true, hint: "The founder's connection to the problem, relevant skills, or insider insight." },
  { key: 'evidenceSoFar', label: 'Signals so far', required: true, hint: 'Real signals already collected (conversations, signups, landing page, users, sales). "None yet" is a valid answer.' },
  { key: 'frequency', label: 'Problem frequency', required: false, hint: 'How often the customer hits the problem.' },
  { key: 'whyNow', label: 'Why now', required: false, hint: 'A trend or shift that makes this urgent now.' },
  { key: 'channels', label: 'Reach channels', required: false, hint: 'Where the customers gather online or offline, and how to reach them.' },
  { key: 'pricing', label: 'Pricing idea', required: false, hint: 'Price point or pricing logic.' },
  { key: 'differentiator', label: 'Differentiator', required: false, hint: 'The unique angle versus alternatives.' },
  { key: 'goal30Days', label: '30-day goal', required: false, hint: 'A realistic validation target for the next 30 days.' },
  { key: 'timeCommitment', label: 'Time commitment', required: false, hint: 'How much time the founder can put in.' },
];

export const IDEA_FACT_KEYS = IDEA_FACTS.map((f) => f.key);
const FACT_BY_KEY = new Map(IDEA_FACTS.map((f) => [f.key, f]));
const MAX_FACT_CHARS = 500;

export function buildIdeaChecklist(facts: Record<string, string>): IdeaStoryChecklistItem[] {
  return IDEA_FACTS.map((f) => ({
    key: f.key,
    label: f.label,
    required: f.required,
    filled: Boolean(facts[f.key]?.trim()),
  }));
}

export function missingRequiredFacts(facts: Record<string, string>): IdeaFactDefinition[] {
  return IDEA_FACTS.filter((f) => f.required && !facts[f.key]?.trim());
}

/**
 * Values that describe a missing answer instead of giving one. Left unchecked, the model fills
 * gaps with these ("None yet mentioned", "... (implied or unstated)"). The checklist would then
 * count them as answered, and the agent would stop asking about them.
 */
const PLACEHOLDER_FACT_PATTERNS = [
  /\b(?:not|never|none|nothing)\b.{0,20}?\b(?:mentioned|stated|provided|specified|given|discussed|shared|said|known)\b/i,
  /\b(?:unstated|unspecified|unknown|implied|inferred|tbd)\b/i,
  /\bn\/a\b/i,
];

export function isPlaceholderFact(value: string): boolean {
  if (!/[\p{L}\p{N}]/u.test(value)) return true;
  return PLACEHOLDER_FACT_PATTERNS.some((re) => re.test(value));
}

/**
 * Merges new facts and recomputes progress. Unknown keys and empty values are ignored;
 * placeholder values ("not mentioned", "unknown", "implied") are rejected so they are still asked about.
 */
export function mergeIdeaFacts(
  draft: IdeaDraft | undefined | null,
  incoming: Record<string, unknown>,
): { draft: IdeaDraft; recorded: string[]; rejected: string[] } {
  const facts: Record<string, string> = { ...(draft?.facts || {}) };
  const recorded: string[] = [];
  const rejected: string[] = [];
  for (const [key, raw] of Object.entries(incoming || {})) {
    if (!FACT_BY_KEY.has(key) || typeof raw !== 'string') continue;
    const value = raw.trim().replace(/\s+/g, ' ');
    if (!value) continue;
    if (isPlaceholderFact(value)) {
      rejected.push(key);
      continue;
    }
    facts[key] = value.length > MAX_FACT_CHARS ? `${value.slice(0, MAX_FACT_CHARS - 1)}…` : value;
    recorded.push(key);
  }
  return {
    draft: {
      ...(draft || {}),
      facts,
      checklist: buildIdeaChecklist(facts),
      complete: missingRequiredFacts(facts).length === 0,
      updatedAt: new Date(),
    },
    recorded,
    rejected,
  };
}

/** Story state for the system prompt. */
export function describeIdeaDraft(draft: IdeaDraft | undefined | null): string {
  const facts = draft?.facts || {};
  const lines = IDEA_FACTS.map((f) => {
    const value = facts[f.key];
    return `- ${f.label} [${f.key}${f.required ? ', required' : ''}]: ${value ? value : '(missing)'}`;
  });
  const missing = missingRequiredFacts(facts).map((f) => f.key);
  return `${lines.join('\n')}\nRequired still missing: ${missing.length ? missing.join(', ') : 'none (story complete)'}`;
}

/** IdeaEvidence Framework rubric (one line per parameter) used to guide and validate scoring. */
export const CLARITY_PARAM_GUIDE: Record<string, string> = {
  pain: 'How strong is the emotional or functional pain?',
  freq: 'How often does the customer hit the problem?',
  workarounds: 'Are people already hacking solutions? (more workarounds = more proof of pain)',
  clarity: 'Can the idea be explained in one simple sentence?',
  whynow: 'Is there a trend or shift making this urgent now?',
  niche: 'Is the persona narrowly defined?',
  emotion: 'Does the founder understand how the problem makes customers feel?',
  behavior: 'Can this group be found talking about the problem online (Reddit, reviews, groups)?',
  channels: 'Does the founder know where they gather online/offline?',
  signals: 'Has the founder collected audience signals (likes, comments, questions, searches)?',
  landing: 'Is there a one-page concept with a clear call to action?',
  waitlist: 'Have people signed up or made a micro-commitment?',
  other_sig: 'Other signal evidence: survey answers, DMs, polls, keyword demand, lead clicks.',
  model: 'Does the revenue model fit the use case?',
  v2p: 'Is the problem urgent enough to justify paying?',
  mon_chan: 'Can users be reached and converted for this model?',
  pricing: 'Has pricing logic been considered (anchoring, tiers, bundles)?',
  skills: 'Does the founder have the skills or access to build and launch?',
  obsession: 'Does the founder deeply care or have insider knowledge?',
  diff: 'Is there a unique insight or execution angle others miss?',
};

export const CLARITY_PARAM_IDS = SCORECARD_DEFINITIONS.flatMap((d) => d.params.map((p) => p.id));

/** "pain (max 6): How strong..." lines grouped by dimension, for the tool description. */
export function clarityRubricText(): string {
  return SCORECARD_DEFINITIONS.map(
    (d) =>
      `${d.short} (${d.max}): ${d.params
        .map((p) => `${p.id} max ${p.max}: ${CLARITY_PARAM_GUIDE[p.id] || p.label}`)
        .join('; ')}`,
  ).join('\n');
}

export interface ScoredIdea {
  scorecard: ScorecardStateMap;
  reasons: Record<string, string>;
  totalPercent: number;
  verdict: string;
  dimensions: { key: string; short: string; score: number; max: number }[];
  strongest: { short: string; score: number; max: number };
  weakest: { short: string; score: number; max: number };
}

/**
 * Validates the agent's 20 parameter scores and builds a self-assessed scorecard.
 * Every parameter is stored unverified: a story is not evidence (BR-01).
 */
export function buildScoredIdea(rawScores: unknown): ScoredIdea {
  const list = Array.isArray(rawScores) ? rawScores : [];
  const byId = new Map<string, { score: number; reason: string }>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof (item as any).paramId === 'string' ? (item as any).paramId.trim() : '';
    const score = Number((item as any).score);
    if (!CLARITY_PARAM_IDS.includes(id) || !Number.isFinite(score)) continue;
    const reason = typeof (item as any).reason === 'string' ? (item as any).reason.trim() : '';
    byId.set(id, { score, reason: reason.slice(0, 200) });
  }
  const missing = CLARITY_PARAM_IDS.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    throw new BadRequestException(
      `Score all 20 IdeaEvidence Framework parameters. Missing: ${missing.join(', ')}.`,
    );
  }

  const scorecard: ScorecardStateMap = {};
  const reasons: Record<string, string> = {};
  for (const dim of SCORECARD_DEFINITIONS) {
    scorecard[dim.key] = {};
    for (const p of dim.params) {
      const entry = byId.get(p.id)!;
      scorecard[dim.key][p.id] = {
        score: Math.max(0, Math.min(p.max, Math.round(entry.score))),
        verified: false,
      };
      reasons[p.id] = entry.reason;
    }
  }

  const computed = computeProjectScorecard(scorecard);
  const dimensions = computed.dimensions.map((d) => ({
    key: d.key,
    short: d.short,
    score: d.score,
    max: d.max,
  }));
  const byRatio = [...dimensions].sort((a, b) => b.score / b.max - a.score / a.max);
  return {
    scorecard,
    reasons,
    totalPercent: computed.totalPercent,
    verdict: getClarityVerdict(computed.totalPercent),
    dimensions,
    strongest: byRatio[0],
    weakest: byRatio[byRatio.length - 1],
  };
}

/** Re-sanitizes a stored scorecard map before it is written to a project (all unverified). */
export function sanitizeStoryScorecard(raw: unknown): ScorecardStateMap {
  const source = raw && typeof raw === 'object' ? (raw as ScorecardStateMap) : {};
  const scorecard: ScorecardStateMap = {};
  for (const dim of SCORECARD_DEFINITIONS) {
    scorecard[dim.key] = {};
    for (const p of dim.params) {
      const score = Number(source[dim.key]?.[p.id]?.score);
      scorecard[dim.key][p.id] = {
        score: Number.isFinite(score) ? Math.max(0, Math.min(p.max, Math.round(score))) : 0,
        verified: false,
      };
    }
  }
  return scorecard;
}

export const STORY_CATEGORIES: BusinessCategory[] = [
  'software',
  'physical_product',
  'service',
  'marketplace',
  'retail',
  'other',
];
export const STORY_STAGES: DevelopmentStage[] = [
  'idea',
  'problem_discovery',
  'solution_validation',
  'mvp_testing',
  'early_traction',
];
export const STORY_HYPOTHESIS_DIMENSIONS = ['desirability', 'feasibility', 'viability'] as const;
export const STORY_RISK_LEVELS = ['low', 'medium', 'high'] as const;

export interface StoryHypothesis {
  statement: string;
  dimension: (typeof STORY_HYPOTHESIS_DIMENSIONS)[number];
  impact: (typeof STORY_RISK_LEVELS)[number];
  uncertainty: (typeof STORY_RISK_LEVELS)[number];
  successCriterion: string;
  recommendedTestMethod: string;
}

function text(value: unknown, max: number): string {
  const clean = typeof value === 'string' ? value.trim() : '';
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

export function normalizeCategory(value: unknown): BusinessCategory {
  return pick(value, STORY_CATEGORIES, 'other');
}

export function normalizeStage(value: unknown): DevelopmentStage {
  return pick(value, STORY_STAGES, 'idea');
}

/** Up to 5 hypotheses with valid enums; statements under 10 characters are dropped. */
export function normalizeStoryHypotheses(raw: unknown): StoryHypothesis[] {
  const list = Array.isArray(raw) ? raw.slice(0, 5) : [];
  return list
    .map((h: any) => ({
      statement: text(h?.statement, 300),
      dimension: pick(h?.dimension, STORY_HYPOTHESIS_DIMENSIONS, 'desirability'),
      impact: pick(h?.impact, STORY_RISK_LEVELS, 'high'),
      uncertainty: pick(h?.uncertainty, STORY_RISK_LEVELS, 'high'),
      successCriterion: text(h?.successCriterion, 300),
      recommendedTestMethod: text(h?.recommendedTestMethod, 200),
    }))
    .filter((h) => h.statement.length >= 10);
}
