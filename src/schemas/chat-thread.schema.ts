import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ChatThreadDocument = HydratedDocument<ChatThread>;
export type CoachMode = 'Challenge' | 'Script' | 'Synthesize';

/**
 * Card types rendered under an AI message.
 * - survey: navigate to the Idea Assessment (no data written)
 * - script: copy-to-clipboard outreach text (no data written)
 * - risk: proposed hypothesis -> HypothesesService.createHypothesis on apply
 * - experiment: proposed experiment -> ExperimentsService.createExperiment on apply
 * - brief: proposed Idea Brief edits -> ProjectsService.updateBrief on apply
 * - evidence: founder-reported observation -> EvidenceService.createEvidence on apply
 */
export type ChatCardType =
  | 'survey'
  | 'risk'
  | 'experiment'
  | 'script'
  | 'brief'
  | 'evidence';

export interface ChatMessageCard {
  id?: string;
  type: ChatCardType;
  title: string;
  body: string;
  meta?: string;
  applied?: boolean;
  appliedAt?: Date;
  result?: Record<string, any>;
  payload?: Record<string, any>;
}

export interface AgentToolTraceItem {
  name: string;
  ok: boolean;
  summary?: string;
}

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'ai';
  text: string;
  mode?: CoachMode;
  contextUsed?: string;
  /** Legacy single card (messages created before the coach agent). */
  card?: ChatMessageCard;
  /** Approval cards proposed by the coach agent. Nothing is saved until applied. */
  cards?: ChatMessageCard[];
  /** Tools the agent called while composing this reply. */
  toolTrace?: AgentToolTraceItem[];
  provider?: 'gemini' | 'deterministic_fallback';
  createdAt: Date;
}

@Schema({ timestamps: true })
export class ChatThread {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ required: true, trim: true, default: 'New Idea Chat' })
  title: string;

  @Prop({ type: Types.ObjectId, ref: 'IdeaProject', index: true })
  mentionProjectId?: Types.ObjectId;

  @Prop({ default: '' })
  ideaSeed: string;

  @Prop({ default: 'Challenge', enum: ['Challenge', 'Script', 'Synthesize'] })
  mode: CoachMode;

  @Prop({ default: false, index: true })
  isPinned: boolean;

  @Prop({ default: false, index: true })
  isArchived: boolean;

  @Prop({
    type: [
      {
        id: { type: String, required: true },
        role: { type: String, required: true, enum: ['user', 'ai'] },
        text: { type: String, required: true },
        mode: { type: String },
        contextUsed: { type: String },
        card: { type: Object },
        cards: { type: [Object], default: undefined },
        toolTrace: { type: [Object], default: undefined },
        provider: { type: String },
        createdAt: { type: Date, default: () => new Date() },
      },
    ],
    default: [],
  })
  messages: ChatMessageItem[];
}

export const ChatThreadSchema = SchemaFactory.createForClass(ChatThread);
