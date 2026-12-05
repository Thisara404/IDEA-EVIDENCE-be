import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  AgentToolTraceItem,
  ChatMessageCard,
  ChatMessageItem,
  CoachMode,
  ExperimentTemplate,
  ExperimentTemplateDocument,
  IdeaDraft,
} from '../../../schemas';
import { buildCoachSystemPrompt } from './coach-prompt';
import {
  CoachTemplateOption,
  CoachToolContext,
  CoachToolsService,
} from './coach-tools.service';
import {
  GeminiClient,
  GeminiContent,
  GeminiPart,
  GeminiRequestError,
  GeminiUsage,
} from './gemini.client';

export const MAX_TOOL_STEPS = 6;
const MAX_CALLS_PER_STEP = 8;
const HISTORY_MESSAGES = 16;
const HISTORY_CHARS_PER_MESSAGE = 1500;

export interface CoachAgentInput {
  userId: string;
  threadId: string;
  mode: CoachMode;
  /** Thread messages before the current user message (oldest first). */
  history: ChatMessageItem[];
  userText: string;
  attachedProjectId?: string;
  /** The thread's idea story (used when no workspace is attached). */
  ideaDraft?: IdeaDraft | null;
}

export interface CoachAgentOutput {
  text: string;
  cards: ChatMessageCard[];
  toolTrace: AgentToolTraceItem[];
  contextUsed: string;
  steps: number;
  usage: GeminiUsage;
  modelName: string;
  /** Present only when story tools changed the idea draft this turn. */
  ideaDraft?: IdeaDraft;
}

function clip(text: string, max: number): string {
  const clean = (text || '').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Converts stored chat messages into Gemini contents. Consecutive same-role messages are
 * merged and a leading model turn is dropped so roles alternate starting with the user.
 * AI messages carry a short note about the cards they showed and whether they were applied.
 */
export function buildHistoryContents(history: ChatMessageItem[]): GeminiContent[] {
  const contents: GeminiContent[] = [];
  for (const message of history.slice(-HISTORY_MESSAGES)) {
    const role: GeminiContent['role'] = message.role === 'user' ? 'user' : 'model';
    let text = clip(message.text, HISTORY_CHARS_PER_MESSAGE);
    if (message.role === 'ai') {
      const cards = message.cards?.length ? message.cards : message.card ? [message.card] : [];
      if (cards.length > 0) {
        text += `\n[Cards shown: ${cards
          .map(
            (c) =>
              `${c.type} "${clip(c.title, 80)}" ${c.applied ? '(applied by founder)' : '(not applied)'}`,
          )
          .join('; ')}]`;
      }
    }
    if (!text) continue;
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      last.parts.push({ text });
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }
  while (contents.length > 0 && contents[0].role === 'model') {
    contents.shift();
  }
  return contents;
}

/** Strips Markdown the chat UI does not render. */
export function sanitizeCoachText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^(\s*)[*•]\s+/gm, '$1- ')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 3000);
}

function extractText(parts: GeminiPart[]): string {
  return parts
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('')
    .trim();
}

/**
 * Multi-turn Gemini function-calling loop for the chat coach.
 * Read tools execute immediately; propose_* tools only collect approval cards.
 */
@Injectable()
export class CoachAgentService {
  constructor(
    private readonly gemini: GeminiClient,
    private readonly tools: CoachToolsService,
    @InjectModel(ExperimentTemplate.name)
    private readonly templateModel: Model<ExperimentTemplateDocument>,
  ) {}

  get isAvailable(): boolean {
    return this.gemini.isConfigured;
  }

  async run(input: CoachAgentInput): Promise<CoachAgentOutput> {
    const [snapshot, templates] = await Promise.all([
      input.attachedProjectId
        ? this.tools.buildWorkspaceSnapshot(input.attachedProjectId, input.userId)
        : Promise.resolve(null),
      this.loadTemplates(),
    ]);

    const ctx: CoachToolContext = {
      userId: input.userId,
      threadId: input.threadId,
      defaultProjectId: snapshot?.projectId,
      founderMessages: [
        ...input.history.filter((m) => m.role === 'user').map((m) => m.text),
        input.userText,
      ].slice(-30),
      proposals: [],
      templates,
      storyMode: !snapshot,
      ideaDraft: input.ideaDraft || null,
      ideaDraftChanged: false,
    };

    const systemInstruction = buildCoachSystemPrompt({
      mode: input.mode,
      snapshot,
      ideaDraft: ctx.ideaDraft,
      today: new Date().toISOString().slice(0, 10),
    });
    const declarations = this.tools.declarations(ctx);

    const contents = buildHistoryContents(input.history);
    const last = contents[contents.length - 1];
    if (last && last.role === 'user') {
      last.parts.push({ text: input.userText });
    } else {
      contents.push({ role: 'user', parts: [{ text: input.userText }] });
    }

    const toolTrace: AgentToolTraceItem[] = [];
    const usage: GeminiUsage = { promptTokens: 0, outputTokens: 0, totalTokens: 0 };
    let steps = 0;
    let finalText: string | null = null;

    for (let step = 0; step < MAX_TOOL_STEPS && finalText === null; step++) {
      const result = await this.gemini.generateContent({
        systemInstruction,
        contents,
        tools: declarations,
        toolMode: 'AUTO',
      });
      steps++;
      this.addUsage(usage, result.usage);
      // Echo the model turn exactly (thought signatures included) before tool results.
      contents.push(result.content);

      const calls = result.content.parts
        .map((p) => p.functionCall)
        .filter((c): c is NonNullable<GeminiPart['functionCall']> => Boolean(c?.name));
      if (calls.length === 0) {
        finalText = extractText(result.content.parts);
        break;
      }

      const responseParts: GeminiPart[] = [];
      for (let i = 0; i < calls.length; i++) {
        const call = calls[i];
        let response: Record<string, unknown>;
        if (i >= MAX_CALLS_PER_STEP) {
          response = { error: 'Too many tool calls in one step; call fewer tools.' };
        } else {
          const executed = await this.tools.execute(call.name, call.args, ctx);
          toolTrace.push(executed.trace);
          response = executed.response;
        }
        responseParts.push({
          functionResponse: {
            ...(call.id ? { id: call.id } : {}),
            name: call.name,
            response,
          },
        });
      }
      contents.push({ role: 'user', parts: responseParts });
    }

    if (finalText === null) {
      // Tool budget exhausted: force a plain-text answer from what was gathered.
      const result = await this.gemini.generateContent({
        systemInstruction,
        contents,
        tools: declarations,
        toolMode: 'NONE',
      });
      steps++;
      this.addUsage(usage, result.usage);
      finalText = extractText(result.content.parts);
    }

    let text = sanitizeCoachText(finalText || '');
    if (!text) {
      if (ctx.proposals.length === 0) {
        throw new GeminiRequestError('Gemini returned an empty reply');
      }
      text = `I prepared ${ctx.proposals.length} suggestion(s) below. Review them and apply the ones that fit.`;
    }

    return {
      text,
      cards: ctx.proposals,
      toolTrace,
      contextUsed: snapshot?.label || 'Idea Discovery',
      steps,
      usage,
      modelName: this.gemini.modelName,
      ...(ctx.ideaDraftChanged && ctx.ideaDraft ? { ideaDraft: ctx.ideaDraft } : {}),
    };
  }

  private async loadTemplates(): Promise<CoachTemplateOption[]> {
    const templates = await this.templateModel
      .find({ isActive: true })
      .select('slug name bestForDimensions')
      .sort({ name: 1 })
      .exec();
    return templates.map((t) => ({
      slug: t.slug,
      name: t.name,
      bestForDimensions: t.bestForDimensions || [],
    }));
  }

  private addUsage(total: GeminiUsage, add: GeminiUsage) {
    total.promptTokens += add.promptTokens;
    total.outputTokens += add.outputTokens;
    total.totalTokens += add.totalTokens;
  }
}
