import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model, Types } from 'mongoose';
import {
  AgentToolTraceItem,
  ChatMessageCard,
  computeRiskScore,
  Evidence,
  EvidenceDocument,
  EvidenceOriginType,
  Hypothesis,
  HypothesisDocument,
  IdeaDraft,
  isOriginVerified,
  RiskLevel,
} from '../../../schemas';
import { DecisionsService } from '../../decisions/decisions.service';
import { EvidenceService } from '../../evidence/evidence.service';
import { ExperimentsService } from '../../experiments/experiments.service';
import { HypothesesService } from '../../hypotheses/hypotheses.service';
import { rankBenchmarksForIdea } from '../../methodology/benchmark-matcher';
import { MethodologyService } from '../../methodology/methodology.service';
import { ProjectsService } from '../../projects/projects.service';
import {
  computeProjectScorecard,
  getClarityVerdict,
} from '../../projects/scorecard-defaults';
import { GeminiFunctionDeclaration } from './gemini.client';
import {
  buildScoredIdea,
  CLARITY_PARAM_IDS,
  clarityRubricText,
  IDEA_FACTS,
  mergeIdeaFacts,
  missingRequiredFacts,
  normalizeCategory,
  normalizeStage,
  normalizeStoryHypotheses,
  STORY_CATEGORIES,
  STORY_STAGES,
} from './idea-story';

export interface CoachTemplateOption {
  slug: string;
  name: string;
  bestForDimensions: string[];
}

/**
 * Per-turn execution context. `userId` always comes from the authenticated request,
 * never from model arguments, so every tool is scoped to the signed-in founder.
 */
export interface CoachToolContext {
  userId: string;
  threadId: string;
  /** Workspace attached to the chat thread (default for tools that take projectId). */
  defaultProjectId?: string;
  /** Founder-authored messages in this thread (used to ground propose_evidence). */
  founderMessages: string[];
  /** Approval cards proposed during this turn. */
  proposals: ChatMessageCard[];
  templates: CoachTemplateOption[];
  /** True when no workspace is attached: the coach completes and scores the idea story. */
  storyMode: boolean;
  /** The thread's idea story; story tools update it and ChatService persists it. */
  ideaDraft: IdeaDraft | null;
  ideaDraftChanged: boolean;
}

export interface CoachToolResult {
  response: Record<string, unknown>;
  trace: AgentToolTraceItem;
}

export interface WorkspaceSnapshot {
  projectId: string;
  label: string;
  text: string;
}

export const MAX_PROPOSALS_PER_TURN = 4;
const LIST_LIMIT = 25;
const DIMENSIONS = ['desirability', 'feasibility', 'viability'] as const;
const RISK_LEVELS = ['low', 'medium', 'high'] as const;
const HYPOTHESIS_STATUSES = [
  'untested',
  'testing',
  'supported',
  'contradicted',
  'inconclusive',
] as const;
const PROPOSABLE_ORIGINS: EvidenceOriginType[] = [
  'participant_observation',
  'quantitative_measurement',
  'external_research',
  'founder_prediction',
];
const BRIEF_FIELDS = [
  'problemStatement',
  'targetAudience',
  'targetMarket',
  'valueProposition',
  'existingAlternatives',
  'revenueHypothesis',
  'keyConstraints',
] as const;
const BRIEF_FIELD_LABELS: Record<(typeof BRIEF_FIELDS)[number], string> = {
  problemStatement: 'Problem statement',
  targetAudience: 'Target audience',
  targetMarket: 'Target market',
  valueProposition: 'Value proposition',
  existingAlternatives: 'Existing alternatives',
  revenueHypothesis: 'Revenue hypothesis',
  keyConstraints: 'Key constraints',
};
const ORIGIN_LABELS: Record<EvidenceOriginType, string> = {
  participant_observation: 'Participant observation',
  quantitative_measurement: 'Quantitative measurement',
  external_research: 'External research',
  founder_prediction: 'Founder prediction',
  ai_statement: 'AI statement',
};

function clip(value: unknown, max = 400): string {
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function strArray(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => clip(v, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function capitalize(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

function normalizeForQuote(text: string): string {
  return text
    .toLowerCase()
    .replace(/[“”"'‘’`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function newCardId(): string {
  return `c_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`;
}

function shortName(title: string): string {
  return (title || 'Workspace').split('—')[0].trim();
}

@Injectable()
export class CoachToolsService {
  private readonly logger = new Logger(CoachToolsService.name);

  constructor(
    private readonly projectsService: ProjectsService,
    private readonly hypothesesService: HypothesesService,
    private readonly experimentsService: ExperimentsService,
    private readonly evidenceService: EvidenceService,
    private readonly decisionsService: DecisionsService,
    @InjectModel(Hypothesis.name)
    private readonly hypothesisModel: Model<HypothesisDocument>,
    @InjectModel(Evidence.name)
    private readonly evidenceModel: Model<EvidenceDocument>,
    @Optional()
    private readonly methodologyService?: MethodologyService,
  ) {}

  // ---------------------------------------------------------------------------
  // Tool declarations (Gemini function-calling schema)
  // ---------------------------------------------------------------------------

  declarations(ctx: CoachToolContext): GeminiFunctionDeclaration[] {
    const projectIdParam = {
      type: 'string',
      description:
        'Workspace id from list_workspaces. Omit to use the workspace attached to this chat.',
    };
    const templateSlugParam: Record<string, unknown> = {
      type: 'string',
      description: `Experiment template slug. Options: ${
        ctx.templates
          .map((t) => `${t.slug} (${t.name}; best for ${t.bestForDimensions.join('/')})`)
          .join('; ') || 'none available'
      }.`,
    };
    if (ctx.templates.length > 0) {
      templateSlugParam.enum = ctx.templates.map((t) => t.slug);
    }

    const tools: GeminiFunctionDeclaration[] = [
      {
        name: 'list_workspaces',
        description:
          "List the founder's active validation workspaces with their IdeaEvidence Framework score and evidence counts. Use when no workspace is attached or the founder refers to another idea.",
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'get_workspace_overview',
        description:
          'Get a workspace overview: idea brief, IdeaEvidence Framework score, hypothesis/experiment/evidence progress, the next recommended step, the system decision recommendation, and the latest founder decision.',
        parameters: {
          type: 'object',
          properties: { projectId: projectIdParam },
        },
      },
      {
        name: 'list_hypotheses',
        description:
          'List hypotheses (riskiest first) with dimension, risk score (impact x uncertainty, 1-9), status, success criterion, and verified/unverified evidence counts.',
        parameters: {
          type: 'object',
          properties: {
            projectId: projectIdParam,
            status: {
              type: 'string',
              enum: [...HYPOTHESIS_STATUSES],
              description: 'Optional status filter.',
            },
          },
        },
      },
      {
        name: 'list_experiments',
        description:
          'List experiments with status, objective, success criteria, linked hypothesis ids, and evidence counts.',
        parameters: {
          type: 'object',
          properties: { projectId: projectIdParam },
        },
      },
      {
        name: 'list_evidence',
        description:
          'List logged evidence records with origin type, whether the origin counts as verified real-world evidence, direction (supports/contradicts/neutral), findings, and limitations.',
        parameters: {
          type: 'object',
          properties: {
            projectId: projectIdParam,
            hypothesisId: {
              type: 'string',
              description: 'Optional: only evidence linked to this hypothesis id.',
            },
          },
        },
      },
      {
        name: 'get_scorecard',
        description:
          'Get the IdeaEvidence Framework scorecard: 5 dimensions, 20 parameters with score/max and verified flag, total and verified percent, verdict, weakest dimension, highest-upside parameter, and closest matched benchmark.',
        parameters: {
          type: 'object',
          properties: { projectId: projectIdParam },
        },
      },
      {
        name: 'get_matched_benchmarks',
        description:
          'Get auto-matched early-stage IT or Non-IT peer benchmarks ranked for this workspace idea (plus any custom comparisons the founder added), with dimension scores, dimension gaps vs this idea, match reasons, and early-stage proof notes. Optionally filter by keyword or sector with query.',
        parameters: {
          type: 'object',
          properties: {
            projectId: projectIdParam,
            query: {
              type: 'string',
              description:
                'Optional company name, sector, or keyword to search across all platform benchmarks.',
            },
          },
        },
      },
      {
        name: 'evaluate_hypothesis',
        description:
          'Run the deterministic evidence evaluation for one hypothesis: suggested status and whether evidence is missing, contradicting, or conflicting. Only verified evidence counts.',
        parameters: {
          type: 'object',
          properties: {
            projectId: projectIdParam,
            hypothesisId: { type: 'string', description: 'Hypothesis id from list_hypotheses.' },
          },
          required: ['hypothesisId'],
        },
      },
      {
        name: 'propose_hypothesis',
        description:
          'Propose a new testable hypothesis for the Risk Board. Creates an approval card; nothing is saved until the founder clicks Apply.',
        parameters: {
          type: 'object',
          properties: {
            projectId: projectIdParam,
            statement: {
              type: 'string',
              description:
                'Falsifiable assumption, e.g. "Independent dental clinics reorder supplies at least weekly and lose 2+ hours to it."',
            },
            dimension: { type: 'string', enum: [...DIMENSIONS] },
            impact: { type: 'string', enum: [...RISK_LEVELS] },
            uncertainty: { type: 'string', enum: [...RISK_LEVELS] },
            recommendedTestMethod: { type: 'string' },
            successCriterion: {
              type: 'string',
              description: 'Measurable pass threshold decided before testing.',
            },
          },
          required: ['statement', 'dimension', 'impact', 'uncertainty'],
        },
      },
      {
        name: 'propose_experiment',
        description:
          'Propose a real-world validation experiment for hypotheses already saved in the workspace (ids from list_hypotheses; a hypothesis proposed in this same reply cannot be linked until the founder applies it). Creates an approval card; nothing is saved until the founder clicks Apply.',
        parameters: {
          type: 'object',
          properties: {
            projectId: projectIdParam,
            hypothesisIds: {
              type: 'array',
              items: { type: 'string' },
              description: '1-5 hypothesis ids from list_hypotheses.',
            },
            templateSlug: templateSlugParam,
            title: { type: 'string' },
            objective: { type: 'string' },
            targetParticipants: { type: 'string' },
            interviewOrTaskPrompts: {
              type: 'array',
              items: { type: 'string' },
              description: 'Non-leading prompts about past behaviour (max 8).',
            },
            successCriteria: { type: 'string' },
          },
          required: ['hypothesisIds', 'templateSlug', 'title', 'objective'],
        },
      },
      {
        name: 'propose_brief_update',
        description:
          'Propose edits to the Idea Brief based on what the founder said. Creates an approval card; nothing is saved until the founder clicks Apply.',
        parameters: {
          type: 'object',
          properties: {
            projectId: projectIdParam,
            fields: {
              type: 'object',
              description: 'Only include fields that should change.',
              properties: Object.fromEntries(
                BRIEF_FIELDS.map((f) => [f, { type: 'string' }]),
              ),
            },
          },
          required: ['fields'],
        },
      },
      {
        name: 'propose_evidence',
        description:
          'Turn a real-world observation the FOUNDER reported in this chat into an evidence record. Only use for things the founder actually observed or measured; never for your own reasoning. Creates an approval card; nothing is saved until the founder clicks Apply.',
        parameters: {
          type: 'object',
          properties: {
            projectId: projectIdParam,
            hypothesisIds: {
              type: 'array',
              items: { type: 'string' },
              description: '1-5 hypothesis ids from list_hypotheses that this evidence tests.',
            },
            founderQuote: {
              type: 'string',
              description:
                "Copy the founder's own words from this chat verbatim (at least a full clause). It is checked against their messages.",
            },
            originType: {
              type: 'string',
              enum: PROPOSABLE_ORIGINS,
              description:
                'participant_observation (interviews/observation), quantitative_measurement (counts, conversions, signups), external_research (needs sourceReference), founder_prediction (opinion, not verified).',
            },
            direction: { type: 'string', enum: ['supports', 'contradicts', 'neutral'] },
            title: { type: 'string' },
            findings: { type: 'string', description: 'What was observed, stated neutrally.' },
            participantCount: { type: 'integer' },
            sourceReference: { type: 'string' },
            limitations: { type: 'string', description: 'Sample size, bias, or context caveats.' },
          },
          required: ['hypothesisIds', 'founderQuote', 'originType', 'direction', 'title', 'findings'],
        },
      },
      {
        name: 'draft_outreach_script',
        description:
          'Give the founder a non-leading outreach message or interview script as a copyable card.',
        parameters: {
          type: 'object',
          properties: {
            script: { type: 'string' },
            channel: {
              type: 'string',
              description: 'e.g. LinkedIn DM, email, Reddit post, interview guide.',
            },
            audience: { type: 'string' },
          },
          required: ['script'],
        },
      },
      {
        name: 'propose_idea_assessment',
        description:
          'Suggest the Idea Assessment, which creates a new validation workspace. Use for a new idea once the customer, problem, and current workaround are clear.',
        parameters: {
          type: 'object',
          properties: {
            ideaSummary: { type: 'string', description: 'One-sentence summary of the idea.' },
            reason: { type: 'string' },
          },
          required: ['ideaSummary'],
        },
      },
    ];
    return ctx.storyMode ? [...tools, ...this.storyDeclarations()] : tools;
  }

  /** Tools for completing and scoring a new idea story (only when no workspace is attached). */
  private storyDeclarations(): GeminiFunctionDeclaration[] {
    const factProperties: Record<string, unknown> = {};
    for (const f of IDEA_FACTS) {
      factProperties[f.key] = { type: 'string', description: f.hint };
    }
    return [
      {
        name: 'record_idea_facts',
        description:
          "Save facts about the founder's idea that they stated in this chat, condensed in their own words. Call it whenever their message adds or corrects facts. Never infer or invent facts they did not say, and never fill a gap with a placeholder such as \"not mentioned\", \"unknown\" or \"(implied)\": leave the key out, because a missing fact is what you ask about next. Returns which required facts are still missing.",
        parameters: {
          type: 'object',
          properties: {
            facts: {
              type: 'object',
              description:
                'Only include keys the founder actually covered. Omit everything else; do not guess a value from the idea itself (e.g. do not assume founder fit or evidence).',
              properties: factProperties,
            },
          },
          required: ['facts'],
        },
      },
      {
        name: 'score_idea_and_propose_workspace',
        description: `Score the completed idea story on all 20 IdeaEvidence Framework parameters and propose a "Create Workspace" card. Only call it when record_idea_facts reports complete: true. Score strictly from what the founder told you: unknown or vague = low; landing, waitlist, other_sig and signals are 0-1 unless the founder reported real signals. Each reason (max 140 chars) must point to what the founder said or what is missing. Rubric:
${clarityRubricText()}`,
        parameters: {
          type: 'object',
          properties: {
            workspaceName: {
              type: 'string',
              description: 'Short brandable workspace name, max 28 characters (e.g. "DentFlow").',
            },
            tagline: {
              type: 'string',
              description: 'What it is in 2-6 words (e.g. "Clinic Inventory Tracker").',
            },
            oneLiner: { type: 'string', description: 'One sentence: who it helps and how.' },
            valueProposition: { type: 'string', description: 'One-sentence value proposition.' },
            category: { type: 'string', enum: STORY_CATEGORIES },
            stage: { type: 'string', enum: STORY_STAGES },
            scores: {
              type: 'array',
              description: 'Exactly one entry per IdeaEvidence Framework parameter (20 entries).',
              items: {
                type: 'object',
                properties: {
                  paramId: { type: 'string', enum: CLARITY_PARAM_IDS },
                  score: { type: 'integer' },
                  reason: { type: 'string' },
                },
                required: ['paramId', 'score', 'reason'],
              },
            },
            hypotheses: {
              type: 'array',
              description:
                'Riskiest testable assumptions from the story, ideally one desirability, one viability, and one feasibility (max 5).',
              items: {
                type: 'object',
                properties: {
                  statement: { type: 'string' },
                  dimension: { type: 'string', enum: [...DIMENSIONS] },
                  impact: { type: 'string', enum: [...RISK_LEVELS] },
                  uncertainty: { type: 'string', enum: [...RISK_LEVELS] },
                  successCriterion: { type: 'string' },
                  recommendedTestMethod: { type: 'string' },
                },
                required: ['statement', 'dimension', 'impact', 'uncertainty'],
              },
            },
          },
          required: [
            'workspaceName',
            'tagline',
            'oneLiner',
            'category',
            'stage',
            'scores',
            'hypotheses',
          ],
        },
      },
    ];
  }

  // ---------------------------------------------------------------------------
  // Execution
  // ---------------------------------------------------------------------------

  async execute(
    name: string,
    rawArgs: Record<string, unknown> | undefined,
    ctx: CoachToolContext,
  ): Promise<CoachToolResult> {
    const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
    try {
      const { response, summary } = await this.dispatch(name, args, ctx);
      return { response, trace: { name, ok: true, summary } };
    } catch (err) {
      const message = this.describeError(err);
      return {
        response: { error: message },
        trace: { name, ok: false, summary: clip(message, 160) },
      };
    }
  }

  private async dispatch(
    name: string,
    args: Record<string, unknown>,
    ctx: CoachToolContext,
  ): Promise<{ response: Record<string, unknown>; summary: string }> {
    switch (name) {
      case 'list_workspaces':
        return this.listWorkspaces(ctx);
      case 'get_workspace_overview':
        return this.getWorkspaceOverview(args, ctx);
      case 'list_hypotheses':
        return this.listHypotheses(args, ctx);
      case 'list_experiments':
        return this.listExperiments(args, ctx);
      case 'list_evidence':
        return this.listEvidence(args, ctx);
      case 'get_scorecard':
        return this.getScorecard(args, ctx);
      case 'get_matched_benchmarks':
        return this.getMatchedBenchmarks(args, ctx);
      case 'evaluate_hypothesis':
        return this.evaluateHypothesis(args, ctx);
      case 'propose_hypothesis':
        return this.proposeHypothesis(args, ctx);
      case 'propose_experiment':
        return this.proposeExperiment(args, ctx);
      case 'propose_brief_update':
        return this.proposeBriefUpdate(args, ctx);
      case 'propose_evidence':
        return this.proposeEvidence(args, ctx);
      case 'draft_outreach_script':
        return this.draftOutreachScript(args, ctx);
      case 'propose_idea_assessment':
        return this.proposeIdeaAssessment(args, ctx);
      case 'record_idea_facts':
        return this.recordIdeaFacts(args, ctx);
      case 'score_idea_and_propose_workspace':
        return this.scoreIdeaAndProposeWorkspace(args, ctx);
      default:
        throw new BadRequestException(`Unknown tool "${name}"`);
    }
  }

  private describeError(err: unknown): string {
    if (err instanceof ForbiddenException) {
      // Do not reveal whether another user's workspace exists.
      return 'Workspace not found or not accessible.';
    }
    if (err instanceof HttpException) {
      const res = err.getResponse() as any;
      const msg = Array.isArray(res?.message) ? res.message.join(', ') : res?.message || err.message;
      return String(msg);
    }
    this.logger.warn(`Coach tool failed unexpectedly: ${String(err)}`);
    return 'The tool failed unexpectedly. Continue without this data.';
  }

  private resolveProjectId(args: Record<string, unknown>, ctx: CoachToolContext): string {
    const projectId = str(args.projectId) || ctx.defaultProjectId || '';
    if (!projectId) {
      throw new BadRequestException(
        'No workspace selected. Call list_workspaces and pass a projectId, or ask the founder which workspace they mean.',
      );
    }
    if (!Types.ObjectId.isValid(projectId)) {
      throw new NotFoundException('Workspace not found. Use a projectId from list_workspaces.');
    }
    return projectId;
  }

  private async resolveHypothesisIds(
    projectObjectId: Types.ObjectId,
    raw: unknown,
  ): Promise<HypothesisDocument[]> {
    const ids = Array.from(new Set(strArray(raw, 5, 64)));
    const validIds = ids.filter((id) => Types.ObjectId.isValid(id));
    const found =
      validIds.length > 0
        ? await this.hypothesisModel
            .find({
              _id: { $in: validIds.map((id) => new Types.ObjectId(id)) },
              projectId: projectObjectId,
            })
            .exec()
        : [];
    if (ids.length > 0 && found.length === ids.length) {
      return found;
    }
    // Saved hypotheses are the only valid link targets; tell the model exactly why so it
    // stops retrying (a hypothesis proposed in this same reply is not saved yet).
    const savedCount = await this.hypothesisModel.countDocuments({ projectId: projectObjectId }).exec();
    if (savedCount === 0) {
      throw new BadRequestException(
        'This workspace has no saved hypotheses yet, and hypotheses proposed in this reply are not saved until the founder applies them. Do not retry: ask the founder to apply the hypothesis card first, then design the experiment.',
      );
    }
    throw new BadRequestException(
      ids.length === 0
        ? 'Provide 1-5 hypothesisIds of saved hypotheses from list_hypotheses.'
        : 'One or more hypothesisIds are not saved hypotheses in this workspace (ids of cards proposed in this reply are not valid). Use ids from list_hypotheses.',
    );
  }

  private ensureProposalCapacity(ctx: CoachToolContext) {
    if (ctx.proposals.length >= MAX_PROPOSALS_PER_TURN) {
      throw new BadRequestException(
        `Proposal limit reached (${MAX_PROPOSALS_PER_TURN} per reply). Ask the founder to review the current cards first.`,
      );
    }
  }

  private addProposal(ctx: CoachToolContext, card: ChatMessageCard) {
    ctx.proposals.push(card);
    return {
      status: 'proposed',
      cardId: card.id,
      note: 'Shown to the founder as an approval card. It is NOT saved until they click Apply.',
    };
  }

  // ---------------------------------------------------------------------------
  // Read tools
  // ---------------------------------------------------------------------------

  private async listWorkspaces(ctx: CoachToolContext) {
    const projects = await this.projectsService.listProjects(ctx.userId, false);
    const workspaces = projects.slice(0, LIST_LIMIT).map((p: any) => ({
      projectId: String(p._id),
      title: p.title,
      category: p.category,
      stage: p.stage,
      scorePercent: p.metrics?.scorePercent ?? null,
      verdict: getClarityVerdict(p.metrics?.scorePercent ?? 0),
      hypotheses: p.metrics?.totalHypotheses ?? 0,
      supportedHypotheses: p.metrics?.supportedHypotheses ?? 0,
      experiments: p.metrics?.totalExperiments ?? 0,
      verifiedEvidence: p.metrics?.verifiedEvidence ?? 0,
      latestDecision: p.metrics?.latestDecision ?? null,
    }));
    return {
      response: { workspaces, attachedProjectId: ctx.defaultProjectId || null },
      summary: `${workspaces.length} workspace(s)`,
    };
  }

  private async getWorkspaceOverview(args: Record<string, unknown>, ctx: CoachToolContext) {
    const projectId = this.resolveProjectId(args, ctx);
    const dash: any = await this.decisionsService.getProjectDashboard(projectId, ctx.userId);
    const project = dash.project;
    const brief = dash.brief || {};
    const progress = dash.progressSummary || {};
    const top = progress.highestRiskUntested;
    return {
      response: {
        project: {
          projectId: String(project._id),
          title: project.title,
          summary: clip(project.shortSummary, 300),
          category: project.category,
          stage: project.stage,
          status: project.status,
        },
        brief: {
          rawDescription: clip(brief.rawDescription, 600),
          ...Object.fromEntries(BRIEF_FIELDS.map((f) => [f, clip(brief[f])])),
        },
        scorecard: {
          totalPercent: dash.scorecard?.totalPercent,
          verifiedPercent: dash.scorecard?.verifiedPercent,
          verdict: getClarityVerdict(dash.scorecard?.totalPercent ?? 0),
        },
        progress: {
          totalHypotheses: progress.totalHypotheses,
          statusCounts: progress.statusCounts,
          dimensionBreakdown: progress.dimensionBreakdown,
          unresolvedCriticalRisks: progress.unresolvedCriticalRisksCount,
          highestRiskUnresolved: top
            ? { hypothesisId: String(top._id), statement: clip(top.statement, 240) }
            : null,
          totalExperiments: progress.totalExperiments,
          completedExperiments: progress.completedExperiments,
          activeExperiments: progress.inProgressExperiments,
          verifiedEvidence: progress.verifiedEvidenceCount,
          unverifiedEvidence: progress.unverifiedEvidenceCount,
        },
        nextRecommendedAction: dash.nextRecommendedAction,
        systemRecommendation: dash.systemDecisionEvaluation,
        latestDecision: dash.latestDecision
          ? {
              outcome: dash.latestDecision.outcome,
              systemRecommendation: dash.latestDecision.systemRecommendation,
              founderRationale: clip(dash.latestDecision.founderRationale, 300),
              decidedAt: dash.latestDecision.decidedAt,
            }
          : null,
      },
      summary: `overview of ${shortName(project.title)}`,
    };
  }

  private async listHypotheses(args: Record<string, unknown>, ctx: CoachToolContext) {
    const projectId = this.resolveProjectId(args, ctx);
    const status = str(args.status);
    const list: any[] = await this.hypothesesService.listHypotheses(projectId, ctx.userId);
    const filtered = status ? list.filter((h) => h.status === status) : list;
    const hypotheses = filtered.slice(0, LIST_LIMIT).map((h) => ({
      hypothesisId: String(h._id),
      statement: clip(h.statement, 300),
      dimension: h.dimension,
      impact: h.impact,
      uncertainty: h.uncertainty,
      riskScore: h.riskScore,
      status: h.status,
      origin: h.origin,
      successCriterion: clip(h.successCriterion, 240),
      recommendedTestMethod: clip(h.recommendedTestMethod, 160),
      verifiedEvidence: h.evidenceSummary?.verifiedCount ?? 0,
      unverifiedEvidence: h.evidenceSummary?.unverifiedCount ?? 0,
    }));
    return {
      response: { hypotheses, total: filtered.length },
      summary: `${filtered.length} hypothesis(es)`,
    };
  }

  private async listExperiments(args: Record<string, unknown>, ctx: CoachToolContext) {
    const projectId = this.resolveProjectId(args, ctx);
    const list: any[] = await this.experimentsService.listExperiments(projectId, ctx.userId);
    const experiments = list.slice(0, LIST_LIMIT).map((e) => ({
      experimentId: String(e._id),
      title: clip(e.title, 160),
      templateSlug: e.templateSlug,
      status: e.status,
      objective: clip(e.objective, 300),
      successCriteria: clip(e.successCriteria, 240),
      hypothesisIds: (e.hypothesisIds || []).map((id: any) => String(id)),
      evidenceCount: e.evidenceCount ?? 0,
      verifiedEvidenceCount: e.verifiedEvidenceCount ?? 0,
      criteriaModifiedAfterStart: Boolean(e.criteriaModifiedAfterStart),
    }));
    return {
      response: { experiments, total: list.length },
      summary: `${list.length} experiment(s)`,
    };
  }

  private async listEvidence(args: Record<string, unknown>, ctx: CoachToolContext) {
    const projectId = this.resolveProjectId(args, ctx);
    const hypothesisId = str(args.hypothesisId);
    if (hypothesisId && !Types.ObjectId.isValid(hypothesisId)) {
      throw new BadRequestException('Unknown hypothesisId. Use an id from list_hypotheses.');
    }
    const list: any[] = await this.evidenceService.listEvidence(projectId, ctx.userId, {
      hypothesisId: hypothesisId || undefined,
    });
    const evidence = list.slice(0, LIST_LIMIT).map((e) => ({
      evidenceId: String(e._id),
      title: clip(e.title, 160),
      originType: e.originType,
      verified: Boolean(e.isVerifiedEvidence),
      direction: e.direction,
      findings: clip(e.findings, 400),
      directQuotesOrMetrics: clip(e.directQuotesOrMetrics, 300),
      participantCount: e.participantCount ?? 0,
      limitations: clip(e.limitations, 200),
      hypothesisIds: (e.hypothesisIds || []).map((id: any) => String(id)),
      experimentId: e.experimentId ? String(e.experimentId) : null,
      observedAt: e.observedAt,
    }));
    const verified = list.filter((e) => e.isVerifiedEvidence).length;
    return {
      response: { evidence, total: list.length, verified, unverified: list.length - verified },
      summary: `${list.length} evidence record(s), ${verified} verified`,
    };
  }

  private async getScorecard(args: Record<string, unknown>, ctx: CoachToolContext) {
    const projectId = this.resolveProjectId(args, ctx);
    const project = await this.projectsService.verifyProjectOwnership(projectId, ctx.userId);
    const computed = computeProjectScorecard(project.scorecard);
    const verifiedEvidenceRecords = await this.evidenceModel
      .countDocuments({ projectId: project._id, isVerifiedEvidence: true })
      .exec();

    let topMatchedBenchmark: Record<string, unknown> | null = null;
    if (this.methodologyService) {
      try {
        const matched = await this.methodologyService.getMatchedBenchmarksForProject(
          projectId,
          ctx.userId,
        );
        const top = matched?.recommended?.[0];
        if (top) {
          topMatchedBenchmark = {
            name: top.name,
            group: top.group,
            categoryTag: top.categoryTag,
            totalPercent: top.totalPercent,
            matchScore: top.matchScore,
            matchReasons: top.matchReasons,
            dims: top.dims,
          };
        }
      } catch {
        // optional enrichment; scorecard remains valid without benchmarks
      }
    }

    const customBenchmarkCount = Array.isArray((project as any).customBenchmarks)
      ? (project as any).customBenchmarks.length
      : 0;

    return {
      response: {
        totalPercent: computed.totalPercent,
        verifiedPercent: computed.verifiedPercent,
        selfAssessedPercent: computed.selfAssessedPercent,
        verdict: getClarityVerdict(computed.totalPercent),
        verifiedEvidenceRecords,
        dimensions: computed.dimensions.map((d) => ({
          key: d.key,
          name: d.name,
          objective: d.objective,
          score: d.score,
          max: d.max,
          params: d.params.map((p) => ({
            paramId: p.id,
            label: p.label,
            score: p.score,
            max: p.max,
            verified: p.verified,
          })),
        })),
        weakestDimension: computed.weakestDim?.key,
        highestUpside: computed.bestBooster,
        topMatchedBenchmark,
        customBenchmarkCount,
        note: 'Scores are the founder\'s IdeaEvidence Framework self-assessment and start from template defaults. A "verified" flag is set by the founder or by logging verified evidence; only evidence records count as proof.',
      },
      summary: `scorecard ${computed.totalPercent}% (${computed.verifiedPercent}% verified)`,
    };
  }

  private async getMatchedBenchmarks(
    args: Record<string, unknown>,
    ctx: CoachToolContext,
  ) {
    const projectId = this.resolveProjectId(args, ctx);
    const project = await this.projectsService.verifyProjectOwnership(
      projectId,
      ctx.userId,
    );
    const computed = computeProjectScorecard(project.scorecard);
    const ideaDims = Object.fromEntries(
      computed.dimensions.map((d) => [d.key, d.score]),
    ) as Record<string, number>;

    const mapGaps = (benchDims: Record<string, number> = {}) => ({
      problem: (ideaDims.problem ?? 0) - (Number(benchDims.problem) || 0),
      market: (ideaDims.market ?? 0) - (Number(benchDims.market) || 0),
      readiness: (ideaDims.readiness ?? 0) - (Number(benchDims.readiness) || 0),
      monetization:
        (ideaDims.monetization ?? 0) - (Number(benchDims.monetization) || 0),
      founder: (ideaDims.founder ?? 0) - (Number(benchDims.founder) || 0),
    });

    const rawCustom = Array.isArray((project as any).customBenchmarks)
      ? (project as any).customBenchmarks
      : [];
    const customBenchmarks = rawCustom.slice(0, 10).map((b: any) => ({
      id: b.id,
      name: b.name,
      categoryTag: b.categoryTag || 'Custom Comparison',
      totalPercent: b.totalPercent,
      dims: b.dims,
      gapsVsIdea: mapGaps(b.dims),
      notes: clip(b.notes, 240),
    }));

    if (!this.methodologyService) {
      return {
        response: {
          projectGroup: null,
          inferredSectors: [],
          totalPlatformBenchmarks: 0,
          benchmarks: [],
          customBenchmarks,
          note: 'Benchmarks are real-world reference points from other early-stage ventures, not evidence that this idea is validated.',
        },
        summary: `${customBenchmarks.length} custom benchmark(s)`,
      };
    }

    const matched = await this.methodologyService.getMatchedBenchmarksForProject(
      projectId,
      ctx.userId,
    );
    const query = str(args.query).toLowerCase();
    const pool = query
      ? (matched.allRanked || [])
          .filter((b) =>
            `${b.name} ${b.categoryTag || ''} ${b.notes || ''} ${b.group}`
              .toLowerCase()
              .includes(query),
          )
          .slice(0, 5)
      : (matched.recommended || []).slice(0, 4);

    const benchmarks = pool.map((b) => ({
      slug: b.slug || b.id,
      name: b.name,
      group: b.group,
      categoryTag: b.categoryTag,
      totalPercent: b.totalPercent,
      matchScore: b.matchScore,
      matchReasons: b.matchReasons,
      notes: clip(b.notes, 240),
      dims: b.dims,
      gapsVsIdea: mapGaps(b.dims as unknown as Record<string, number>),
    }));

    return {
      response: {
        projectGroup: matched.projectGroup,
        inferredSectors: matched.inferredSectors,
        totalPlatformBenchmarks: matched.totalAvailable,
        benchmarks,
        customBenchmarks,
        note: 'Benchmarks are real-world reference points from other early-stage ventures, not evidence that this idea is validated. Negative gapsVsIdea values show where this idea currently trails the benchmark.',
      },
      summary: `${benchmarks.length} matched benchmark(s) (${matched.projectGroup})`,
    };
  }

  private async evaluateHypothesis(args: Record<string, unknown>, ctx: CoachToolContext) {
    const projectId = this.resolveProjectId(args, ctx);
    const hypothesisId = str(args.hypothesisId);
    const evaluation = await this.evidenceService.evaluateHypothesisForUser(
      projectId,
      hypothesisId,
      ctx.userId,
    );
    return {
      response: { ...evaluation },
      summary: `evaluation: ${evaluation.suggestedStatus}`,
    };
  }

  // ---------------------------------------------------------------------------
  // Proposal tools (approval cards only; nothing is written here)
  // ---------------------------------------------------------------------------

  private async proposeHypothesis(args: Record<string, unknown>, ctx: CoachToolContext) {
    this.ensureProposalCapacity(ctx);
    const projectId = this.resolveProjectId(args, ctx);
    await this.projectsService.verifyProjectOwnership(projectId, ctx.userId);

    const statement = clip(args.statement, 400);
    if (statement.length < 10) {
      throw new BadRequestException('statement must be a full, testable sentence.');
    }
    const dimension = str(args.dimension);
    if (!(DIMENSIONS as readonly string[]).includes(dimension)) {
      throw new BadRequestException('dimension must be desirability, feasibility, or viability.');
    }
    const impact = ((RISK_LEVELS as readonly string[]).includes(str(args.impact))
      ? str(args.impact)
      : 'high') as RiskLevel;
    const uncertainty = ((RISK_LEVELS as readonly string[]).includes(str(args.uncertainty))
      ? str(args.uncertainty)
      : 'high') as RiskLevel;
    const riskScore = computeRiskScore(impact, uncertainty);

    const card: ChatMessageCard = {
      id: newCardId(),
      type: 'risk',
      title: 'Add hypothesis to Risk Board',
      body: statement,
      meta: `${capitalize(dimension)} · Risk ${riskScore}/9`,
      applied: false,
      payload: {
        projectId,
        statement,
        dimension,
        impact,
        uncertainty,
        recommendedTestMethod: clip(args.recommendedTestMethod, 200),
        successCriterion: clip(args.successCriterion, 300),
      },
    };
    return { response: this.addProposal(ctx, card), summary: 'proposed hypothesis' };
  }

  private async proposeExperiment(args: Record<string, unknown>, ctx: CoachToolContext) {
    this.ensureProposalCapacity(ctx);
    const projectId = this.resolveProjectId(args, ctx);
    const project = await this.projectsService.verifyProjectOwnership(projectId, ctx.userId);
    const hypotheses = await this.resolveHypothesisIds(project._id, args.hypothesisIds);

    const templateSlug = str(args.templateSlug);
    const template = ctx.templates.find((t) => t.slug === templateSlug);
    if (!template) {
      throw new BadRequestException(
        `Unknown templateSlug. Use one of: ${ctx.templates.map((t) => t.slug).join(', ')}.`,
      );
    }
    const title = clip(args.title, 140);
    const objective = clip(args.objective, 600);
    if (title.length < 5 || objective.length < 10) {
      throw new BadRequestException('title and objective are required.');
    }
    const successCriteria = clip(args.successCriteria, 400);

    const card: ChatMessageCard = {
      id: newCardId(),
      type: 'experiment',
      title,
      body: successCriteria ? `${objective}\nSuccess: ${successCriteria}` : objective,
      meta: `${template.name} · tests ${hypotheses.length} hypothesis(es)`,
      applied: false,
      payload: {
        projectId,
        hypothesisIds: hypotheses.map((h) => String(h._id)),
        templateSlug,
        title,
        objective,
        targetParticipants: clip(args.targetParticipants, 300),
        interviewOrTaskPrompts: strArray(args.interviewOrTaskPrompts, 8, 300),
        successCriteria,
      },
    };
    return { response: this.addProposal(ctx, card), summary: 'proposed experiment' };
  }

  private async proposeBriefUpdate(args: Record<string, unknown>, ctx: CoachToolContext) {
    this.ensureProposalCapacity(ctx);
    const projectId = this.resolveProjectId(args, ctx);
    await this.projectsService.verifyProjectOwnership(projectId, ctx.userId);

    const rawFields =
      args.fields && typeof args.fields === 'object' ? (args.fields as Record<string, unknown>) : {};
    const fields: Record<string, string> = {};
    for (const key of BRIEF_FIELDS) {
      const value = clip(rawFields[key], 800);
      if (value) fields[key] = value;
    }
    const keys = Object.keys(fields) as Array<(typeof BRIEF_FIELDS)[number]>;
    if (keys.length === 0) {
      throw new BadRequestException(
        `Provide at least one brief field to change: ${BRIEF_FIELDS.join(', ')}.`,
      );
    }

    const card: ChatMessageCard = {
      id: newCardId(),
      type: 'brief',
      title: 'Update Idea Brief',
      body: keys.map((k) => `${BRIEF_FIELD_LABELS[k]}: ${fields[k]}`).join('\n'),
      meta: `${keys.length} field(s)`,
      applied: false,
      payload: { projectId, fields },
    };
    return { response: this.addProposal(ctx, card), summary: 'proposed brief update' };
  }

  private async proposeEvidence(args: Record<string, unknown>, ctx: CoachToolContext) {
    this.ensureProposalCapacity(ctx);
    const projectId = this.resolveProjectId(args, ctx);
    const project = await this.projectsService.verifyProjectOwnership(projectId, ctx.userId);

    // Grounding guard (BR-02): evidence must trace back to something the founder said.
    const quote = clip(args.founderQuote, 600);
    const normalizedQuote = normalizeForQuote(quote);
    const founderCorpus = normalizeForQuote(ctx.founderMessages.join(' \n '));
    if (normalizedQuote.length < 12 || !founderCorpus.includes(normalizedQuote)) {
      throw new BadRequestException(
        "founderQuote must be copied verbatim from the founder's own messages in this chat. If the founder has not reported a real observation, do not propose evidence; ask them what they observed instead.",
      );
    }

    const originType = str(args.originType) as EvidenceOriginType;
    if (!PROPOSABLE_ORIGINS.includes(originType)) {
      throw new BadRequestException(`originType must be one of: ${PROPOSABLE_ORIGINS.join(', ')}.`);
    }
    const direction = str(args.direction);
    if (!['supports', 'contradicts', 'neutral'].includes(direction)) {
      throw new BadRequestException('direction must be supports, contradicts, or neutral.');
    }
    const sourceReference = clip(args.sourceReference, 300);
    if (originType === 'external_research' && !sourceReference) {
      throw new BadRequestException(
        'external_research needs a sourceReference (URL or citation) provided by the founder.',
      );
    }
    const title = clip(args.title, 140);
    const findings = clip(args.findings, 1000);
    if (title.length < 3 || findings.length < 10) {
      throw new BadRequestException('title and findings are required.');
    }
    const hypotheses = await this.resolveHypothesisIds(project._id, args.hypothesisIds);
    const participantCount =
      typeof args.participantCount === 'number' && Number.isFinite(args.participantCount)
        ? Math.max(0, Math.min(100000, Math.round(args.participantCount)))
        : undefined;
    const verified = isOriginVerified(originType);

    const card: ChatMessageCard = {
      id: newCardId(),
      type: 'evidence',
      title: `Log evidence: ${title}`,
      body: findings,
      meta: `${ORIGIN_LABELS[originType]} · ${verified ? 'Verified origin' : 'Unverified'} · ${capitalize(direction)}`,
      applied: false,
      payload: {
        projectId,
        hypothesisIds: hypotheses.map((h) => String(h._id)),
        originType,
        direction,
        title,
        findings,
        directQuotesOrMetrics: `Founder report: "${quote}"`,
        participantCount,
        sourceReference:
          sourceReference || 'Reported by the founder in the IdeaEvidence coach chat',
        limitations: clip(args.limitations, 400),
      },
    };
    return { response: this.addProposal(ctx, card), summary: 'proposed evidence record' };
  }

  private async draftOutreachScript(args: Record<string, unknown>, ctx: CoachToolContext) {
    this.ensureProposalCapacity(ctx);
    const script = clip(args.script, 1500);
    if (script.length < 20) {
      throw new BadRequestException('script is too short.');
    }
    const channel = clip(args.channel, 60);
    const audience = clip(args.audience, 120);
    const card: ChatMessageCard = {
      id: newCardId(),
      type: 'script',
      title: channel ? `Outreach script · ${channel}` : 'Non-leading outreach script',
      body: script,
      meta: audience ? `For ${audience}` : 'Copy & send',
      applied: false,
      payload: { channel, audience },
    };
    return { response: this.addProposal(ctx, card), summary: 'drafted outreach script' };
  }

  private async proposeIdeaAssessment(args: Record<string, unknown>, ctx: CoachToolContext) {
    this.ensureProposalCapacity(ctx);
    if (ctx.proposals.some((c) => c.type === 'survey')) {
      throw new BadRequestException('An Idea Assessment card is already included in this reply.');
    }
    const ideaSummary = clip(args.ideaSummary, 200);
    if (ideaSummary.length < 5) {
      throw new BadRequestException('ideaSummary is required.');
    }
    const card: ChatMessageCard = {
      id: newCardId(),
      type: 'survey',
      title: 'Generate your validation workspace',
      body:
        clip(args.reason, 300) ||
        'Answer a few quick precision questions to create your named workspace, idea brief, first hypotheses, and baseline scorecard.',
      meta: 'Next step · Idea Assessment',
      applied: false,
      payload: { ideaSummary },
    };
    return { response: this.addProposal(ctx, card), summary: 'suggested Idea Assessment' };
  }

  // ---------------------------------------------------------------------------
  // Idea story tools (no workspace attached)
  // ---------------------------------------------------------------------------

  private ensureStoryMode(ctx: CoachToolContext) {
    if (!ctx.storyMode) {
      throw new BadRequestException(
        'Idea story tools are only for new ideas in chats without an attached workspace.',
      );
    }
    if (ctx.ideaDraft?.projectId) {
      throw new BadRequestException(
        'A workspace was already created from this chat. For a different idea, ask the founder to start a new chat.',
      );
    }
  }

  private async recordIdeaFacts(args: Record<string, unknown>, ctx: CoachToolContext) {
    this.ensureStoryMode(ctx);
    const incoming = args.facts && typeof args.facts === 'object' ? (args.facts as Record<string, unknown>) : {};
    const { draft, recorded, rejected } = mergeIdeaFacts(ctx.ideaDraft, incoming);
    const placeholderNote = rejected.length
      ? `Not saved (${rejected.join(', ')}): placeholders such as "not mentioned", "unknown" or "implied" are not facts. Leave a fact out until the founder covers it, then ask them about it.`
      : undefined;
    if (recorded.length === 0) {
      throw new BadRequestException(
        placeholderNote ||
          `No recognised facts. Use these keys with the founder's own words: ${IDEA_FACTS.map((f) => f.key).join(', ')}.`,
      );
    }
    ctx.ideaDraft = draft;
    ctx.ideaDraftChanged = true;
    const missing = missingRequiredFacts(draft.facts);
    return {
      response: {
        recorded,
        ...(placeholderNote ? { notSaved: placeholderNote } : {}),
        complete: draft.complete,
        missingRequired: missing.map((f) => ({ key: f.key, label: f.label, whatToAsk: f.hint })),
        missingOptional: IDEA_FACTS.filter((f) => !f.required && !draft.facts[f.key]).map((f) => f.key),
        next: draft.complete
          ? 'Story complete: call score_idea_and_propose_workspace now.'
          : 'Ask about the most important missing required fact (one or two questions).',
      },
      summary: `recorded ${recorded.length} fact(s)${draft.complete ? ', story complete' : ''}`,
    };
  }

  private async scoreIdeaAndProposeWorkspace(
    args: Record<string, unknown>,
    ctx: CoachToolContext,
  ) {
    this.ensureStoryMode(ctx);
    const facts = ctx.ideaDraft?.facts || {};
    const missing = missingRequiredFacts(facts);
    if (missing.length > 0) {
      throw new BadRequestException(
        `The story is not complete yet. Record the founder's answers first; still missing: ${missing
          .map((f) => f.key)
          .join(', ')}.`,
      );
    }
    this.ensureProposalCapacity(ctx);
    if (ctx.proposals.some((c) => c.type === 'workspace')) {
      throw new BadRequestException('A workspace card is already included in this reply.');
    }

    const workspaceName = clip(args.workspaceName, 40);
    const oneLiner = clip(args.oneLiner, 240);
    if (workspaceName.length < 2 || oneLiner.length < 10) {
      throw new BadRequestException('workspaceName and a one-sentence oneLiner are required.');
    }
    const tagline = clip(args.tagline, 80);
    const valueProposition = clip(args.valueProposition, 300) || oneLiner;
    const category = normalizeCategory(str(args.category));
    const stage = normalizeStage(str(args.stage));

    const scored = buildScoredIdea(args.scores);

    const hypotheses = normalizeStoryHypotheses(args.hypotheses);
    if (hypotheses.length === 0) {
      throw new BadRequestException(
        'Include at least one testable hypothesis (statement, dimension, impact, uncertainty).',
      );
    }

    const title = clip(tagline ? `${workspaceName} — ${tagline}` : workspaceName, 120);
    const card: ChatMessageCard = {
      id: newCardId(),
      type: 'workspace',
      title: `Create workspace: ${workspaceName}`,
      body: [
        oneLiner,
        `Strongest: ${scored.strongest.short} ${scored.strongest.score}/${scored.strongest.max} · Weakest: ${scored.weakest.short} ${scored.weakest.score}/${scored.weakest.max}`,
        `Includes ${hypotheses.length} starter hypothes${hypotheses.length === 1 ? 'is' : 'es'}. Scores are self-assessed until you log real evidence.`,
      ].join('\n'),
      meta: `IdeaEvidence Framework ${scored.totalPercent}% · ${scored.verdict}`,
      applied: false,
      payload: {
        title,
        workspaceName,
        oneLiner,
        valueProposition,
        category,
        stage,
        facts: { ...facts },
        scorecard: scored.scorecard,
        reasons: scored.reasons,
        totalPercent: scored.totalPercent,
        verdict: scored.verdict,
        dimensions: scored.dimensions,
        hypotheses,
      },
    };

    ctx.ideaDraft = {
      ...(ctx.ideaDraft as IdeaDraft),
      lastScore: { totalPercent: scored.totalPercent, verdict: scored.verdict },
      updatedAt: new Date(),
    };
    ctx.ideaDraftChanged = true;

    let topMatchedBenchmark: Record<string, unknown> | null = null;
    if (this.methodologyService) {
      try {
        const allBenchmarks = await this.methodologyService.listBenchmarks();
        const matchRes = rankBenchmarksForIdea(
          {
            title,
            shortSummary: oneLiner,
            category,
            stage,
            brief: {
              rawDescription: facts.idea,
              problemStatement: facts.problem,
              targetAudience: facts.customer,
              valueProposition,
              existingAlternatives: facts.alternatives,
              revenueHypothesis: facts.business_model,
            },
          },
          allBenchmarks,
        );
        const top = matchRes?.recommended?.[0];
        if (top) {
          topMatchedBenchmark = {
            name: top.name,
            group: top.group,
            categoryTag: top.categoryTag,
            totalPercent: top.totalPercent,
            matchScore: top.matchScore,
            matchReasons: top.matchReasons,
          };
        }
      } catch {
        // non-fatal preview enrichment
      }
    }

    return {
      response: {
        ...this.addProposal(ctx, card),
        totalPercent: scored.totalPercent,
        verdict: scored.verdict,
        dimensions: scored.dimensions,
        strongest: scored.strongest,
        weakest: scored.weakest,
        ...(topMatchedBenchmark ? { topMatchedBenchmark } : {}),
        reminder:
          'Tell the founder the score and verdict from these numbers, the strongest and weakest dimension, and that Create Workspace sets it up and opens their dashboard. Scores are self-assessed, not evidence.',
      },
      summary: `scored ${scored.totalPercent}% (${scored.verdict})`,
    };
  }

  // ---------------------------------------------------------------------------
  // Context snapshot for the system prompt
  // ---------------------------------------------------------------------------

  async buildWorkspaceSnapshot(
    projectId: string,
    userId: string,
  ): Promise<WorkspaceSnapshot | null> {
    try {
      const { project, brief } = await this.projectsService.getProjectDetails(projectId, userId);
      const [hypotheses, verifiedCount] = await Promise.all([
        this.hypothesisModel
          .find({ projectId: project._id })
          .sort({ riskScore: -1, createdAt: 1 })
          .limit(6)
          .exec(),
        this.evidenceModel
          .countDocuments({ projectId: project._id, isVerifiedEvidence: true })
          .exec(),
      ]);
      const scorecard = computeProjectScorecard(project.scorecard);
      let benchmarkLine: string | null = null;
      if (this.methodologyService) {
        try {
          const matched =
            await this.methodologyService.getMatchedBenchmarksForProject(
              projectId,
              userId,
            );
          const top = matched?.recommended?.[0];
          if (top) {
            benchmarkLine = `Closest matched benchmark: "${top.name}" (${top.group === 'it' ? 'IT' : 'Non-IT'}, ${top.categoryTag || 'General'}, ${top.totalPercent}%, ${top.matchScore}% idea match)`;
          }
        } catch {
          // non-fatal snapshot enrichment
        }
      }
      const customBenchmarksList = Array.isArray(
        (project as any).customBenchmarks,
      )
        ? (project as any).customBenchmarks
        : [];
      const customLine =
        customBenchmarksList.length > 0
          ? `Founder custom comparisons: ${customBenchmarksList
              .slice(0, 3)
              .map((b: any) => `${b.name} (${b.totalPercent}%)`)
              .join(', ')}`
          : null;

      const lines = [
        `Workspace: "${project.title}" (projectId: ${String(project._id)}; ${project.category}, stage ${project.stage})`,
        `IdeaEvidence Framework score: ${scorecard.totalPercent}% (${getClarityVerdict(scorecard.totalPercent)}), ${scorecard.verifiedPercent}% marked verified; ${verifiedCount} verified evidence record(s).`,
        ...(benchmarkLine ? [benchmarkLine] : []),
        ...(customLine ? [customLine] : []),
        `Problem: ${clip(brief.problemStatement, 240) || 'not defined yet'}`,
        `Target audience: ${clip(brief.targetAudience, 200) || 'not defined yet'}`,
        `Value proposition: ${clip(brief.valueProposition, 200) || 'not defined yet'}`,
        hypotheses.length > 0
          ? `Top hypotheses (riskiest first):\n${hypotheses
              .map(
                (h) =>
                  `- [${String(h._id)}] ${h.dimension}, risk ${h.riskScore}/9, ${h.status}: ${clip(h.statement, 180)}`,
              )
              .join('\n')}`
          : 'No hypotheses yet.',
      ];
      return {
        projectId: String(project._id),
        label: `@${shortName(project.title)} · ${verifiedCount} verified`,
        text: lines.join('\n'),
      };
    } catch {
      return null;
    }
  }
}
