import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  AIInteraction,
  AIInteractionDocument,
  ChatCardType,
  ChatMessageCard,
  ChatMessageItem,
  ChatThread,
  ChatThreadDocument,
  CoachMode,
  Evidence,
  EvidenceDocument,
  EvidenceOriginType,
  Hypothesis,
  HypothesisDocument,
  IdeaBrief,
  IdeaBriefDocument,
  IdeaDraft,
  IdeaProject,
  IdeaProjectDocument,
} from '../../schemas';
import { EvidenceService } from '../evidence/evidence.service';
import { ExperimentsService } from '../experiments/experiments.service';
import { HypothesesService } from '../hypotheses/hypotheses.service';
import { ChatStoryWorkspaceInput, OnboardingService } from '../onboarding/onboarding.service';
import { ProjectsService } from '../projects/projects.service';
import {
  CoachAgentInput,
  CoachAgentOutput,
  CoachAgentService,
} from './agent/coach-agent.service';
import { newCardId } from './agent/coach-tools.service';
import {
  IDEA_FACTS,
  normalizeCategory,
  normalizeStage,
  normalizeStoryHypotheses,
  sanitizeStoryScorecard,
} from './agent/idea-story';

export interface CreateThreadDto {
  initialPrompt?: string;
  mentionProjectId?: string | null;
  mode?: CoachMode;
}

export interface SendMessageDto {
  text: string;
  mode?: CoachMode;
  /** A project id attaches that workspace; null or '' detaches the current one. */
  mentionProjectId?: string | null;
}

export interface UpdateThreadDto {
  title?: string;
  /** A project id attaches that workspace; null or '' detaches the current one. */
  mentionProjectId?: string | null;
  mode?: CoachMode;
  isPinned?: boolean;
  isArchived?: boolean;
}

/** cardId used by the client for the single `card` on messages created before the agent. */
export const LEGACY_CARD_ID = 'legacy';

const COACH_MODES: CoachMode[] = ['Challenge', 'Script', 'Synthesize'];
const APPLICABLE_CARD_TYPES: ChatCardType[] = [
  'risk',
  'experiment',
  'brief',
  'evidence',
  'workspace',
];
const MAX_MESSAGE_CHARS = 8000;

type FallbackContext = {
  project: IdeaProjectDocument;
  brief: IdeaBriefDocument | null;
  hypotheses: HypothesisDocument[];
  verifiedCount: number;
};

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    @InjectModel(ChatThread.name)
    private readonly threadModel: Model<ChatThreadDocument>,
    @InjectModel(IdeaProject.name)
    private readonly projectModel: Model<IdeaProjectDocument>,
    @InjectModel(IdeaBrief.name)
    private readonly briefModel: Model<IdeaBriefDocument>,
    @InjectModel(Hypothesis.name)
    private readonly hypothesisModel: Model<HypothesisDocument>,
    @InjectModel(Evidence.name)
    private readonly evidenceModel: Model<EvidenceDocument>,
    @InjectModel(AIInteraction.name)
    private readonly aiInteractionModel: Model<AIInteractionDocument>,
    private readonly coachAgent: CoachAgentService,
    private readonly projectsService: ProjectsService,
    private readonly hypothesesService: HypothesesService,
    private readonly experimentsService: ExperimentsService,
    private readonly evidenceService: EvidenceService,
    private readonly onboardingService: OnboardingService,
  ) {}

  async listThreads(userId: string) {
    return this.threadModel
      .find({ userId: new Types.ObjectId(userId) })
      .sort({ isPinned: -1, updatedAt: -1 })
      .exec();
  }

  async getThread(threadId: string, userId: string) {
    if (!Types.ObjectId.isValid(threadId)) {
      throw new NotFoundException('Chat thread not found');
    }
    const thread = await this.threadModel.findById(threadId).exec();
    if (!thread) {
      throw new NotFoundException('Chat thread not found');
    }
    if (thread.userId.toString() !== userId) {
      throw new ForbiddenException('Access denied to this chat thread');
    }
    return thread;
  }

  async createThread(userId: string, dto: CreateThreadDto) {
    const cleanPrompt = this.cleanMessageText(dto.initialPrompt);
    if (cleanPrompt) {
      this.assertMeaningfulText(cleanPrompt);
    }
    const mode = this.resolveMode(dto.mode, 'Challenge');
    const mentionId = await this.resolveOwnedProjectId(dto.mentionProjectId, userId);

    const thread = await this.threadModel.create({
      userId: new Types.ObjectId(userId),
      title: cleanPrompt ? this.deriveTitle(cleanPrompt) : 'New Idea Chat',
      mentionProjectId: mentionId,
      ideaSeed: cleanPrompt,
      mode,
      messages: [],
    });

    if (!cleanPrompt) {
      return thread;
    }

    const userMessage = this.buildUserMessage(cleanPrompt);
    const reply = await this.composeReply({
      userId,
      threadId: thread._id.toString(),
      mode,
      history: [],
      userText: cleanPrompt,
      attachedProjectId: mentionId?.toString(),
      ideaDraft: null,
    });
    thread.messages.push(userMessage, reply.message);
    this.applyIdeaDraft(thread, reply.ideaDraft);
    await thread.save();
    return thread;
  }

  async updateThread(threadId: string, userId: string, dto: UpdateThreadDto) {
    const thread = await this.getThread(threadId, userId);
    if (dto.title?.trim()) {
      thread.title = dto.title.trim().slice(0, 120);
    }
    if (dto.mode && COACH_MODES.includes(dto.mode)) {
      thread.mode = dto.mode;
    }
    await this.applyMentionChange(thread, dto.mentionProjectId, userId);
    if (typeof dto.isArchived === 'boolean') {
      thread.isArchived = dto.isArchived;
      if (dto.isArchived) {
        thread.isPinned = false;
      }
    }
    if (typeof dto.isPinned === 'boolean') {
      thread.isPinned = dto.isPinned;
      if (dto.isPinned) {
        thread.isArchived = false;
      }
    }
    await thread.save();
    return thread;
  }

  async sendMessage(threadId: string, userId: string, dto: SendMessageDto) {
    const cleanText = this.cleanMessageText(dto.text);
    if (!cleanText) {
      throw new BadRequestException('Message text is required');
    }
    this.assertMeaningfulText(cleanText);

    const thread = await this.getThread(threadId, userId);
    const activeMode = this.resolveMode(dto.mode, thread.mode || 'Challenge');
    thread.mode = activeMode;
    await this.applyMentionChange(thread, dto.mentionProjectId, userId);

    const history: ChatMessageItem[] = [...thread.messages];
    if (history.length === 0) {
      thread.title = this.deriveTitle(cleanText);
      thread.ideaSeed = cleanText;
    }

    thread.messages.push(this.buildUserMessage(cleanText));
    const reply = await this.composeReply({
      userId,
      threadId: thread._id.toString(),
      mode: activeMode,
      history,
      userText: cleanText,
      attachedProjectId: thread.mentionProjectId?.toString(),
      ideaDraft: thread.ideaDraft || null,
    });
    thread.messages.push(reply.message);
    this.applyIdeaDraft(thread, reply.ideaDraft);

    await thread.save();
    return thread;
  }

  /**
   * Executes an approval card server-side using the payload the agent stored, then marks
   * it applied. The client never supplies the payload, so it cannot be tampered with.
   */
  async applyCard(threadId: string, messageId: string, cardId: string, userId: string) {
    const thread = await this.getThread(threadId, userId);
    const message = thread.messages.find((m) => m.id === messageId);
    if (!message) {
      throw new NotFoundException('Message not found');
    }
    const isLegacy = cardId === LEGACY_CARD_ID;
    const card = isLegacy
      ? message.card
      : (message.cards || []).find((c) => c.id === cardId);
    if (!card) {
      throw new NotFoundException('Card not found');
    }
    if (!APPLICABLE_CARD_TYPES.includes(card.type)) {
      throw new BadRequestException('This card does not save anything to your workspace');
    }
    if (card.applied) {
      throw new BadRequestException('This suggestion was already applied');
    }
    if (card.type === 'workspace') {
      return this.applyWorkspaceCard(thread, messageId, cardId, card, userId);
    }
    const projectId = String(card.payload?.projectId || thread.mentionProjectId || '');
    if (!projectId) {
      throw new BadRequestException('Attach a workspace to this chat before applying');
    }

    // Atomic claim prevents double-apply from concurrent clicks.
    const claimed = await this.setCardAppliedFlag(thread._id, messageId, cardId, isLegacy, true);
    if (!claimed) {
      throw new BadRequestException('This suggestion was already applied');
    }

    let result: Record<string, any>;
    try {
      result = await this.executeCard(card, projectId, userId);
    } catch (err) {
      await this.setCardAppliedFlag(thread._id, messageId, cardId, isLegacy, false);
      throw err;
    }

    const base = isLegacy ? 'messages.$[m].card' : 'messages.$[m].cards.$[c]';
    await this.threadModel
      .updateOne(
        { _id: thread._id },
        { $set: { [`${base}.appliedAt`]: new Date(), [`${base}.result`]: result } },
        { arrayFilters: this.cardArrayFilters(messageId, cardId, isLegacy) },
      )
      .exec();

    const updated = await this.threadModel.findById(thread._id).exec();
    return { thread: updated, result };
  }

  async deleteMessage(threadId: string, messageId: string, userId: string) {
    const thread = await this.getThread(threadId, userId);
    const exists = (thread.messages || []).some((m) => m.id === messageId);
    if (!exists) {
      throw new NotFoundException('Message not found');
    }

    const updated = await this.threadModel
      .findByIdAndUpdate(
        thread._id,
        { $pull: { messages: { id: messageId } } },
        { new: true },
      )
      .exec();

    return updated;
  }

  async deleteThread(threadId: string, userId: string) {
    const thread = await this.getThread(threadId, userId);
    await this.threadModel.findByIdAndDelete(thread._id).exec();
    return { deleted: true, threadId };
  }

  // ---------------------------------------------------------------------------
  // Reply composition
  // ---------------------------------------------------------------------------

  private async composeReply(
    input: CoachAgentInput,
  ): Promise<{ message: ChatMessageItem; ideaDraft?: IdeaDraft }> {
    const startedAt = Date.now();
    if (this.coachAgent.isAvailable) {
      try {
        const output = await this.coachAgent.run(input);
        void this.recordInteraction(input, Date.now() - startedAt, output);
        return {
          message: {
            id: `a_${Date.now()}`,
            role: 'ai',
            text: output.text,
            mode: input.mode,
            contextUsed: output.contextUsed,
            cards: output.cards,
            toolTrace: output.toolTrace,
            provider: 'gemini',
            createdAt: new Date(),
          },
          ideaDraft: output.ideaDraft,
        };
      } catch (err: any) {
        this.logger.warn(
          `Coach agent failed, using deterministic fallback: ${err?.message || err}`,
        );
      }
    }

    const fallback = await this.buildFallbackReply(input);
    void this.recordInteraction(input, Date.now() - startedAt, null);
    return { message: fallback };
  }

  /** Persists the idea story returned by the agent (keeps a workspace link already made). */
  private applyIdeaDraft(thread: ChatThreadDocument, draft: IdeaDraft | undefined) {
    if (!draft) return;
    thread.ideaDraft = {
      ...draft,
      ...(thread.ideaDraft?.projectId ? { projectId: thread.ideaDraft.projectId } : {}),
    };
    thread.markModified('ideaDraft');
  }

  private async recordInteraction(
    input: CoachAgentInput,
    latencyMs: number,
    output: CoachAgentOutput | null,
  ) {
    try {
      await this.aiInteractionModel.create({
        projectId:
          input.attachedProjectId && Types.ObjectId.isValid(input.attachedProjectId)
            ? new Types.ObjectId(input.attachedProjectId)
            : undefined,
        userId: new Types.ObjectId(input.userId),
        taskType: 'coach_agent',
        provider: output ? 'gemini' : 'deterministic_fallback',
        modelName: output ? output.modelName : 'rule-coach-v1',
        latencyMs,
        fallbackUsed: !output,
        structuredOutputSummary: output
          ? {
              mode: input.mode,
              steps: output.steps,
              tools: output.toolTrace.map((t) => `${t.name}${t.ok ? '' : ':error'}`),
              cards: output.cards.map((c) => c.type),
              storyComplete: output.ideaDraft?.complete,
              promptTokens: output.usage.promptTokens,
              outputTokens: output.usage.outputTokens,
            }
          : { mode: input.mode },
      });
    } catch {
      // Non-blocking telemetry
    }
  }

  private async buildFallbackReply(input: CoachAgentInput): Promise<ChatMessageItem> {
    const ctx = input.attachedProjectId
      ? await this.loadFallbackContext(input.attachedProjectId, input.userId)
      : null;
    const mode = input.mode;
    const base = {
      id: `a_${Date.now()}`,
      role: 'ai' as const,
      mode,
      provider: 'deterministic_fallback' as const,
      createdAt: new Date(),
    };

    // New-idea discovery: no workspace attached to this chat.
    if (!ctx) {
      const userMessageCount = input.history.filter((m) => m.role === 'user').length + 1;
      if (userMessageCount === 1) {
        return {
          ...base,
          text: 'Interesting direction! Before we score this idea, who is the exact person feeling this pain most today, and what workaround are they currently paying for or hacking together?',
          contextUsed: 'New Idea Discovery',
          cards: [
            {
              id: newCardId(),
              type: 'survey',
              title: 'Ready when you are',
              body: 'Reply normally here to sharpen your idea, or jump straight into the quick Idea Assessment whenever you want to generate your validation workspace.',
              meta: 'Next Step · Assessment',
              applied: false,
            },
          ],
        };
      }
      return {
        ...base,
        text: 'Great clarity—I have what I need to calibrate your 100% validation scorecard. Continue to the dedicated Idea Assessment page whenever you are ready, or keep chatting here.',
        contextUsed: 'Ready for Assessment',
        cards: [
          {
            id: newCardId(),
            type: 'survey',
            title: 'Move to Idea Assessment',
            body: 'Answer a few quick precision questions to automatically create your named workspace and baseline scorecard.',
            meta: 'Recommended',
            applied: false,
          },
        ],
      };
    }

    const projectId = ctx.project._id.toString();
    const projTitle = ctx.project.title || 'your idea';
    const contextUsed = `@${projTitle.split('—')[0].trim()} · ${ctx.verifiedCount} verified`;
    const targetAudience = ctx.brief?.targetAudience || 'target early adopters';
    const topRisk = ctx.hypotheses[0];

    if (mode === 'Script') {
      const scriptText = `Hey [Name] — quick question. How are you handling ${projTitle.toLowerCase()} right now? Most ${targetAudience} I spoke with lose hours every week to manual workarounds. Not pitching anything—just trying to understand the last time that broke for you.`;
      return {
        ...base,
        text: `Here is a non-leading outreach message tailored for ${targetAudience}. Remember: ask about their past week, never pitch your solution in the opener.`,
        contextUsed,
        cards: [
          {
            id: newCardId(),
            type: 'script',
            title: 'Non-Leading Outreach DM',
            body: scriptText,
            meta: 'Copy & Send',
            applied: false,
          },
        ],
      };
    }

    if (mode === 'Synthesize') {
      const cards: ChatMessageCard[] = topRisk
        ? [
            {
              id: newCardId(),
              type: 'experiment',
              title: 'Run 10-Customer Commitment Test',
              body: `Test "${topRisk.statement}" with a concrete offer or past-behavior interview.`,
              meta: 'Recommended Experiment',
              applied: false,
              payload: {
                projectId,
                hypothesisIds: [topRisk._id.toString()],
                templateSlug: 'customer_interview',
                title: `Discovery Sprint: ${projTitle.slice(0, 40)}`,
                objective: `Test "${topRisk.statement}" with a concrete offer or past-behavior interview.`,
              },
            },
          ]
        : [];
      return {
        ...base,
        text: `For "${projTitle}", you currently have ${ctx.verifiedCount} verified real-world evidence record(s). The fastest next step is a focused commitment or interview test before writing code.`,
        contextUsed,
        cards,
      };
    }

    // Default: Challenge mode
    const suggestedRisk = topRisk
      ? `Customers in "${targetAudience}" already accept their current workaround and will not switch for "${projTitle}".`
      : `Target customers do not experience "${input.userText.slice(0, 60)}" frequently enough to pay for a dedicated solution.`;

    return {
      ...base,
      text: `Let's pressure-test "${projTitle}". Compliments don't prove demand—what concrete evidence shows ${targetAudience} are losing time or money today? I drafted a high-risk assumption you can add straight to your Risk Board.`,
      contextUsed,
      cards: [
        {
          id: newCardId(),
          type: 'risk',
          title: 'Add High-Risk Assumption to Board',
          body: suggestedRisk,
          meta: 'Desirability · High Risk',
          applied: false,
          payload: {
            projectId,
            statement: suggestedRisk,
            dimension: 'desirability',
            impact: 'high',
            uncertainty: 'high',
          },
        },
      ],
    };
  }

  private async loadFallbackContext(
    projectId: string,
    userId: string,
  ): Promise<FallbackContext | null> {
    if (!Types.ObjectId.isValid(projectId)) return null;
    const project = await this.projectModel
      .findOne({
        _id: new Types.ObjectId(projectId),
        ownerId: new Types.ObjectId(userId),
      })
      .exec();
    if (!project) return null;

    const [brief, hypotheses, verifiedCount] = await Promise.all([
      this.briefModel.findOne({ projectId: project._id }).exec(),
      this.hypothesisModel.find({ projectId: project._id }).sort({ riskScore: -1 }).exec(),
      this.evidenceModel
        .countDocuments({ projectId: project._id, isVerifiedEvidence: true })
        .exec(),
    ]);
    return { project, brief, hypotheses, verifiedCount };
  }

  // ---------------------------------------------------------------------------
  // Card execution
  // ---------------------------------------------------------------------------

  /**
   * Creates the validation workspace from a scored idea story. One workspace per chat: the
   * thread's idea draft is claimed atomically with a pre-allocated project id before anything
   * is written, and every claim is released if creation fails.
   */
  private async applyWorkspaceCard(
    thread: ChatThreadDocument,
    messageId: string,
    cardId: string,
    card: ChatMessageCard,
    userId: string,
  ) {
    if (thread.ideaDraft?.projectId) {
      throw new BadRequestException('A workspace was already created from this chat');
    }
    const claimedCard = await this.setCardAppliedFlag(thread._id, messageId, cardId, false, true);
    if (!claimedCard) {
      throw new BadRequestException('This suggestion was already applied');
    }

    const projectObjectId = new Types.ObjectId();
    const claimedThread = await this.threadModel
      .updateOne(
        { _id: thread._id, 'ideaDraft.projectId': null },
        { $set: { 'ideaDraft.projectId': projectObjectId } },
        { timestamps: false },
      )
      .exec();
    if (!claimedThread?.matchedCount) {
      await this.setCardAppliedFlag(thread._id, messageId, cardId, false, false);
      throw new BadRequestException('A workspace was already created from this chat');
    }

    const input = this.buildWorkspaceInput(card, projectObjectId);
    try {
      await this.onboardingService.createWorkspaceFromChatStory(userId, input);
    } catch (err) {
      await Promise.all([
        this.threadModel
          .updateOne(
            { _id: thread._id },
            { $unset: { 'ideaDraft.projectId': '' } },
            { timestamps: false },
          )
          .exec(),
        this.setCardAppliedFlag(thread._id, messageId, cardId, false, false),
      ]);
      throw err;
    }

    const result = {
      kind: 'workspace',
      projectId: projectObjectId.toString(),
      title: input.title,
      scorePercent: Number(card.payload?.totalPercent) || 0,
      verdict: String(card.payload?.verdict || ''),
    };
    // Attach the new workspace so the conversation continues with its context.
    await this.threadModel
      .updateOne(
        { _id: thread._id },
        {
          $set: {
            mentionProjectId: projectObjectId,
            'messages.$[m].cards.$[c].appliedAt': new Date(),
            'messages.$[m].cards.$[c].result': result,
          },
        },
        { arrayFilters: this.cardArrayFilters(messageId, cardId, false) },
      )
      .exec();

    const updated = await this.threadModel.findById(thread._id).exec();
    return { thread: updated, result };
  }

  /** Maps a workspace card's stored payload to the onboarding workspace input (re-validated). */
  private buildWorkspaceInput(
    card: ChatMessageCard,
    projectId: Types.ObjectId,
  ): ChatStoryWorkspaceInput {
    const p = card.payload || {};
    const facts: Record<string, string> =
      p.facts && typeof p.facts === 'object' ? (p.facts as Record<string, string>) : {};
    const fact = (key: string) => (typeof facts[key] === 'string' ? facts[key].trim() : '');
    const oneLiner = String(p.oneLiner || '').trim();
    const join = (parts: string[], sep: string) => parts.filter(Boolean).join(sep);

    return {
      projectId,
      title: String(p.title || p.workspaceName || 'New Validation Workspace').slice(0, 120),
      shortSummary: (oneLiner || fact('idea')).slice(0, 240),
      category: normalizeCategory(p.category),
      stage: normalizeStage(p.stage),
      scorecard: sanitizeStoryScorecard(p.scorecard),
      brief: {
        rawDescription: join([fact('idea'), oneLiner && oneLiner !== fact('idea') ? oneLiner : ''], '\n'),
        problemStatement: join(
          [fact('problem'), fact('frequency') && `Frequency: ${fact('frequency')}`],
          ' ',
        ),
        targetAudience: fact('targetCustomer'),
        valueProposition: String(p.valueProposition || oneLiner).slice(0, 300),
        existingAlternatives: fact('currentAlternatives'),
        revenueHypothesis: join(
          [fact('businessModel'), fact('pricing') && `Pricing: ${fact('pricing')}`],
          ' — ',
        ),
        keyConstraints: join(
          [
            fact('timeCommitment') && `Time: ${fact('timeCommitment')}`,
            fact('goal30Days') && `30-day goal: ${fact('goal30Days')}`,
          ],
          ' · ',
        ),
        clarificationQa: IDEA_FACTS.filter((f) => fact(f.key)).map((f) => ({
          question: f.label,
          answer: fact(f.key),
        })),
      },
      hypotheses: normalizeStoryHypotheses(p.hypotheses),
      founderGoal: fact('goal30Days') || undefined,
    };
  }

  private async executeCard(
    card: ChatMessageCard,
    projectId: string,
    userId: string,
  ): Promise<Record<string, any>> {
    const p = card.payload || {};
    switch (card.type) {
      case 'risk': {
        const hypothesis = await this.hypothesesService.createHypothesis(projectId, userId, {
          statement: p.statement || card.body,
          dimension: p.dimension || 'desirability',
          impact: p.impact || 'high',
          uncertainty: p.uncertainty || 'high',
          recommendedTestMethod: p.recommendedTestMethod || '',
          successCriterion: p.successCriterion || '',
          origin: 'ai_suggested',
        });
        return { kind: 'hypothesis', hypothesisId: hypothesis._id.toString() };
      }
      case 'experiment': {
        let hypothesisIds: string[] = Array.isArray(p.hypothesisIds)
          ? p.hypothesisIds.map(String)
          : p.hypothesisId
            ? [String(p.hypothesisId)]
            : [];
        if (hypothesisIds.length === 0) {
          // Legacy cards without a linked hypothesis: use the riskiest one in the workspace.
          const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
          const top = await this.hypothesisModel
            .findOne({ projectId: project._id })
            .sort({ riskScore: -1 })
            .exec();
          if (!top) {
            throw new BadRequestException('Add a hypothesis to this workspace first');
          }
          hypothesisIds = [top._id.toString()];
        }
        const prompts: string[] = Array.isArray(p.interviewOrTaskPrompts)
          ? p.interviewOrTaskPrompts
          : [];
        const experiment = await this.experimentsService.createExperiment(projectId, userId, {
          hypothesisIds,
          templateSlug: p.templateSlug || 'customer_interview',
          title: p.title || card.title,
          objective: p.objective || card.body,
          targetParticipants: p.targetParticipants || undefined,
          interviewOrTaskPrompts: prompts.length > 0 ? prompts : undefined,
          successCriteria: p.successCriteria || undefined,
        });
        return { kind: 'experiment', experimentId: experiment._id.toString() };
      }
      case 'brief': {
        const fields = p.fields && typeof p.fields === 'object' ? p.fields : {};
        await this.projectsService.updateBrief(projectId, userId, {
          problemStatement: fields.problemStatement,
          targetAudience: fields.targetAudience,
          targetMarket: fields.targetMarket,
          valueProposition: fields.valueProposition,
          existingAlternatives: fields.existingAlternatives,
          revenueHypothesis: fields.revenueHypothesis,
          keyConstraints: fields.keyConstraints,
        });
        return { kind: 'brief', fields: Object.keys(fields) };
      }
      case 'evidence': {
        const created = await this.evidenceService.createEvidence(projectId, userId, {
          hypothesisIds: Array.isArray(p.hypothesisIds) ? p.hypothesisIds.map(String) : [],
          originType: p.originType as EvidenceOriginType,
          direction: p.direction || 'neutral',
          title: p.title || card.title,
          findings: p.findings || card.body,
          directQuotesOrMetrics: p.directQuotesOrMetrics || '',
          sourceReference: p.sourceReference || '',
          participantCount:
            typeof p.participantCount === 'number' ? p.participantCount : undefined,
          limitations: p.limitations || '',
        });
        return {
          kind: 'evidence',
          evidenceId: created.evidence._id.toString(),
          verified: created.evidence.isVerifiedEvidence,
        };
      }
      default:
        throw new BadRequestException('This card does not save anything to your workspace');
    }
  }

  private cardArrayFilters(messageId: string, cardId: string, isLegacy: boolean) {
    return isLegacy ? [{ 'm.id': messageId }] : [{ 'm.id': messageId }, { 'c.id': cardId }];
  }

  /**
   * Flips `applied` only if it currently has the opposite value; returns whether this call won.
   * The guard lives in the query filter and success is read from `matchedCount`: the schema's
   * `timestamps` would otherwise bump `updatedAt` and make `modifiedCount` 1 even when no card
   * matched, letting two concurrent clicks both execute the write.
   */
  private async setCardAppliedFlag(
    threadObjectId: Types.ObjectId,
    messageId: string,
    cardId: string,
    isLegacy: boolean,
    applied: boolean,
  ): Promise<boolean> {
    const expectedBefore = applied ? { $ne: true } : true;
    const path = isLegacy ? 'messages.$[m].card.applied' : 'messages.$[m].cards.$[c].applied';
    const messageMatch = isLegacy
      ? { id: messageId, 'card.applied': expectedBefore }
      : { id: messageId, cards: { $elemMatch: { id: cardId, applied: expectedBefore } } };
    const res = await this.threadModel
      .updateOne(
        { _id: threadObjectId, messages: { $elemMatch: messageMatch } },
        { $set: { [path]: applied } },
        { arrayFilters: this.cardArrayFilters(messageId, cardId, isLegacy), timestamps: false },
      )
      .exec();
    return (res?.matchedCount || 0) > 0;
  }

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  private async applyMentionChange(
    thread: ChatThreadDocument,
    mentionProjectId: string | null | undefined,
    userId: string,
  ) {
    if (mentionProjectId === undefined) return;
    if (mentionProjectId === null || mentionProjectId === '') {
      thread.mentionProjectId = undefined;
      return;
    }
    const ownedId = await this.resolveOwnedProjectId(mentionProjectId, userId);
    if (!ownedId) {
      // Same message for "missing" and "someone else's" so workspace ids cannot be probed.
      throw new NotFoundException('Workspace not found');
    }
    thread.mentionProjectId = ownedId;
  }

  private async resolveOwnedProjectId(
    projectId: string | null | undefined,
    userId: string,
  ): Promise<Types.ObjectId | undefined> {
    if (!projectId || !Types.ObjectId.isValid(projectId)) return undefined;
    const project = await this.projectModel
      .findOne({
        _id: new Types.ObjectId(projectId),
        ownerId: new Types.ObjectId(userId),
      })
      .select('_id')
      .exec();
    return project?._id;
  }

  private resolveMode(mode: CoachMode | undefined, fallback: CoachMode): CoachMode {
    return mode && COACH_MODES.includes(mode) ? mode : fallback;
  }

  private cleanMessageText(text: string | undefined): string {
    return (text || '').trim().slice(0, MAX_MESSAGE_CHARS);
  }

  private assertMeaningfulText(text: string): void {
    const stripped = text.replace(/\s+/g, '');
    if (!/[\p{L}\p{N}]/u.test(stripped)) {
      throw new BadRequestException(
        'Please enter a meaningful message or idea (avoid symbol-only text).',
      );
    }
    const alnumCount = (stripped.match(/[\p{L}\p{N}]/gu) || []).length;
    if (stripped.length >= 6 && alnumCount / stripped.length < 0.3) {
      throw new BadRequestException(
        'Your message looks like random symbols. Write a short phrase or question.',
      );
    }
  }

  private deriveTitle(text: string): string {
    return text.length > 40 ? text.slice(0, 37) + '...' : text;
  }

  private buildUserMessage(text: string): ChatMessageItem {
    return {
      id: `u_${Date.now()}`,
      role: 'user',
      text,
      createdAt: new Date(),
    };
  }
}
