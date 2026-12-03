import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  ChatMessageCard,
  ChatMessageItem,
  ChatThread,
  ChatThreadDocument,
  CoachMode,
  Evidence,
  EvidenceDocument,
  Hypothesis,
  HypothesisDocument,
  IdeaBrief,
  IdeaBriefDocument,
  IdeaProject,
  IdeaProjectDocument,
} from '../../schemas';

export interface CreateThreadDto {
  initialPrompt?: string;
  mentionProjectId?: string;
  mode?: CoachMode;
}

export interface SendMessageDto {
  text: string;
  mode?: CoachMode;
  mentionProjectId?: string;
}

export interface UpdateThreadDto {
  title?: string;
  mentionProjectId?: string;
  mode?: CoachMode;
  isPinned?: boolean;
  isArchived?: boolean;
}

@Injectable()
export class ChatService {
  private readonly apiKey: string;
  private readonly modelName: string;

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
    private readonly configService: ConfigService,
  ) {
    this.apiKey = this.configService.get<string>('GEMINI_API_KEY', '').trim();
    this.modelName = this.configService.get<string>(
      'GEMINI_MODEL',
      'gemini-2.5-flash',
    );
  }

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
    const cleanPrompt = (dto.initialPrompt || '').trim();
    const title = cleanPrompt
      ? cleanPrompt.length > 40
        ? cleanPrompt.slice(0, 37) + '...'
        : cleanPrompt
      : 'New Idea Chat';

    const messages: ChatMessageItem[] = [];
    let mentionId: Types.ObjectId | undefined;
    if (dto.mentionProjectId && Types.ObjectId.isValid(dto.mentionProjectId)) {
      const proj = await this.projectModel
        .findOne({
          _id: new Types.ObjectId(dto.mentionProjectId),
          ownerId: new Types.ObjectId(userId),
        })
        .exec();
      if (proj) mentionId = proj._id;
    }

    if (cleanPrompt) {
      messages.push({
        id: `u_${Date.now()}`,
        role: 'user',
        text: cleanPrompt,
        createdAt: new Date(),
      });

      const projectContext = mentionId
        ? await this.loadProjectContext(mentionId.toString(), userId)
        : null;

      const aiMsg = await this.generateCoachReply(
        cleanPrompt,
        dto.mode || 'Challenge',
        projectContext,
        1,
        true,
      );
      messages.push(aiMsg);
    }

    return this.threadModel.create({
      userId: new Types.ObjectId(userId),
      title,
      mentionProjectId: mentionId,
      ideaSeed: cleanPrompt,
      mode: dto.mode || 'Challenge',
      messages,
    });
  }

  async updateThread(threadId: string, userId: string, dto: UpdateThreadDto) {
    const thread = await this.getThread(threadId, userId);
    if (dto.title?.trim()) {
      thread.title = dto.title.trim();
    }
    if (dto.mode && ['Challenge', 'Script', 'Synthesize'].includes(dto.mode)) {
      thread.mode = dto.mode;
    }
    if (dto.mentionProjectId && Types.ObjectId.isValid(dto.mentionProjectId)) {
      const proj = await this.projectModel
        .findOne({
          _id: new Types.ObjectId(dto.mentionProjectId),
          ownerId: new Types.ObjectId(userId),
        })
        .exec();
      if (proj) {
        thread.mentionProjectId = proj._id;
      }
    }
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
    const cleanText = (dto.text || '').trim();
    if (!cleanText) {
      throw new BadRequestException('Message text is required');
    }

    const thread = await this.getThread(threadId, userId);
    const activeMode: CoachMode =
      dto.mode && ['Challenge', 'Script', 'Synthesize'].includes(dto.mode)
        ? dto.mode
        : thread.mode || 'Challenge';
    thread.mode = activeMode;

    if (dto.mentionProjectId && Types.ObjectId.isValid(dto.mentionProjectId)) {
      const proj = await this.projectModel
        .findOne({
          _id: new Types.ObjectId(dto.mentionProjectId),
          ownerId: new Types.ObjectId(userId),
        })
        .exec();
      if (proj) thread.mentionProjectId = proj._id;
    }

    if (thread.messages.length === 0) {
      thread.title =
        cleanText.length > 40 ? cleanText.slice(0, 37) + '...' : cleanText;
      thread.ideaSeed = cleanText;
    }

    thread.messages.push({
      id: `u_${Date.now()}`,
      role: 'user',
      text: cleanText,
      createdAt: new Date(),
    });

    const projectContext = thread.mentionProjectId
      ? await this.loadProjectContext(thread.mentionProjectId.toString(), userId)
      : null;

    const userMsgCount = thread.messages.filter((m) => m.role === 'user').length;
    const isDiscoverySeed = Boolean(thread.ideaSeed) && !thread.mentionProjectId;

    const aiReply = await this.generateCoachReply(
      cleanText,
      activeMode,
      projectContext,
      userMsgCount,
      isDiscoverySeed,
    );
    thread.messages.push(aiReply);

    await thread.save();
    return thread;
  }

  async markCardApplied(threadId: string, messageId: string, userId: string) {
    const thread = await this.getThread(threadId, userId);
    const msg = thread.messages.find((m) => m.id === messageId);
    if (!msg || !msg.card) {
      throw new NotFoundException('Message card not found');
    }
    msg.card = { ...msg.card, applied: true };
    thread.markModified('messages');
    await thread.save();
    return thread;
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

  private async loadProjectContext(projectId: string, userId: string) {
    const project = await this.projectModel
      .findOne({
        _id: new Types.ObjectId(projectId),
        ownerId: new Types.ObjectId(userId),
      })
      .exec();
    if (!project) return null;

    const [brief, hypotheses, evidence] = await Promise.all([
      this.briefModel.findOne({ projectId: project._id }).exec(),
      this.hypothesisModel
        .find({ projectId: project._id })
        .sort({ riskScore: -1 })
        .exec(),
      this.evidenceModel.find({ projectId: project._id }).exec(),
    ]);

    return {
      project,
      brief,
      hypotheses,
      verifiedCount: evidence.filter((e) => e.isVerifiedEvidence).length,
    };
  }

  private async generateCoachReply(
    userText: string,
    mode: CoachMode,
    ctx: {
      project: IdeaProjectDocument;
      brief: IdeaBriefDocument | null;
      hypotheses: HypothesisDocument[];
      verifiedCount: number;
    } | null,
    userMsgCount: number,
    isDiscoverySeed: boolean,
  ): Promise<ChatMessageItem> {
    const contextLabel = ctx
      ? `@${ctx.project.title.split('—')[0].trim()} · ${ctx.verifiedCount} verified`
      : 'Idea Discovery';

    if (isDiscoverySeed && userMsgCount === 1) {
      return {
        id: `a_${Date.now() + 1}`,
        role: 'ai',
        text: `Interesting direction! Before we score this idea, who is the exact person feeling this pain most today, and what workaround are they currently paying for or hacking together?`,
        mode,
        contextUsed: 'New Idea Discovery',
        card: {
          type: 'survey',
          title: 'Ready when you are',
          body: 'Reply normally here to sharpen your idea, or jump straight into the quick Idea Assessment whenever you want to generate your validation workspace.',
          meta: 'Next Step · Assessment',
          applied: false,
        },
        createdAt: new Date(),
      };
    }

    if (isDiscoverySeed && userMsgCount >= 2) {
      return {
        id: `a_${Date.now() + 1}`,
        role: 'ai',
        text: `Great clarity—I have what I need to calibrate your 100% validation scorecard. Continue to the dedicated Idea Assessment page whenever you are ready, or keep chatting here.`,
        mode,
        contextUsed: 'Ready for Assessment',
        card: {
          type: 'survey',
          title: 'Move to Idea Assessment',
          body: 'Answer a few quick precision questions to automatically create your named workspace and baseline scorecard.',
          meta: 'Recommended',
          applied: false,
        },
        createdAt: new Date(),
      };
    }

    const llmReply = await this.tryGeminiReply(userText, mode, ctx);
    if (llmReply) {
      return {
        id: `a_${Date.now() + 1}`,
        role: 'ai',
        text: llmReply.text,
        mode,
        contextUsed: contextLabel,
        card: llmReply.card,
        createdAt: new Date(),
      };
    }

    const projTitle = ctx?.project.title || 'your idea';
    const targetAudience = ctx?.brief?.targetAudience || 'target early adopters';
    const topRisk = ctx?.hypotheses?.[0];

    if (mode === 'Script') {
      const scriptText = `Hey [Name] — quick question. How are you handling ${projTitle.toLowerCase()} right now? Most ${targetAudience} I spoke with lose hours every week to manual workarounds. Not pitching anything—just trying to understand the last time that broke for you.`;
      return {
        id: `a_${Date.now() + 1}`,
        role: 'ai',
        text: `Here is a non-leading outreach message tailored for ${targetAudience}. Remember: ask about their past week, never pitch your solution in the opener.`,
        mode,
        contextUsed: contextLabel,
        card: {
          type: 'script',
          title: 'Non-Leading Outreach DM',
          body: scriptText,
          meta: 'Copy & Send',
          applied: false,
        },
        createdAt: new Date(),
      };
    }

    if (mode === 'Synthesize') {
      return {
        id: `a_${Date.now() + 1}`,
        role: 'ai',
        text: `For "${projTitle}", you currently have ${ctx?.verifiedCount || 0} verified real-world evidence record(s). The fastest next step is a focused commitment or interview test before writing code.`,
        mode,
        contextUsed: contextLabel,
        card: {
          type: 'experiment',
          title: 'Run 10-Customer Commitment Test',
          body: `Test "${topRisk?.statement || `Will ${targetAudience} commit time or money to solve this pain?`}" with a concrete offer or past-behavior interview.`,
          meta: 'Recommended Experiment',
          applied: false,
          payload: {
            hypothesisId: topRisk?._id?.toString(),
            templateSlug: 'customer_interview',
            title: `Discovery Sprint: ${projTitle.slice(0, 40)}`,
          },
        },
        createdAt: new Date(),
      };
    }

    // Default: Challenge mode
    const suggestedRisk = topRisk
      ? `Customers in "${targetAudience}" already accept their current workaround and will not switch for "${projTitle}".`
      : `Target customers do not experience "${userText.slice(0, 60)}" frequently enough to pay for a dedicated solution.`;

    return {
      id: `a_${Date.now() + 1}`,
      role: 'ai',
      text: `Let's pressure-test "${projTitle}". Compliments don't prove demand—what concrete evidence shows ${targetAudience} are losing time or money today? I drafted a high-risk assumption you can add straight to your Risk Board.`,
      mode,
      contextUsed: contextLabel,
      card: {
        type: 'risk',
        title: 'Add High-Risk Assumption to Board',
        body: suggestedRisk,
        meta: 'Desirability · High Risk',
        applied: false,
        payload: {
          statement: suggestedRisk,
          dimension: 'desirability',
          impact: 'high',
          uncertainty: 'high',
        },
      },
      createdAt: new Date(),
    };
  }

  private async tryGeminiReply(
    userText: string,
    mode: CoachMode,
    ctx: {
      project: IdeaProjectDocument;
      brief: IdeaBriefDocument | null;
      hypotheses: HypothesisDocument[];
      verifiedCount: number;
    } | null,
  ): Promise<{ text: string; card?: ChatMessageCard } | null> {
    if (!this.apiKey) return null;
    try {
      const cardType =
        mode === 'Script' ? 'script' : mode === 'Synthesize' ? 'experiment' : 'risk';
      const prompt = `You are a blunt, evidence-first startup validation coach (Strategyzer & Mom Test style).
Mode: ${mode}
Workspace: ${ctx ? `${ctx.project.title} (${ctx.project.category}, ${ctx.verifiedCount} verified signals)` : 'New Idea'}
Top Risk: ${ctx?.hypotheses?.[0]?.statement || 'None yet'}
User message: "${userText}"

Reply concisely (2-3 sentences max) and include one actionable card of type "${cardType}".
Return JSON:
{
  "text": string,
  "card": {
    "type": "${cardType}",
    "title": string,
    "body": string,
    "meta": string
  }
}`;

      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${this.modelName}:generateContent?key=${this.apiKey}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.35,
          },
        }),
      });
      if (!res.ok) return null;
      const data: any = await res.json();
      const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed?.text) return null;
      return {
        text: parsed.text,
        card: parsed.card
          ? {
              ...parsed.card,
              applied: false,
            }
          : undefined,
      };
    } catch {
      return null;
    }
  }
}
