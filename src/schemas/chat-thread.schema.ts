import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ChatThreadDocument = HydratedDocument<ChatThread>;
export type CoachMode = 'Challenge' | 'Script' | 'Synthesize';

export interface ChatMessageCard {
  type: 'survey' | 'risk' | 'experiment' | 'script';
  title: string;
  body: string;
  meta?: string;
  applied?: boolean;
  payload?: Record<string, any>;
}

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'ai';
  text: string;
  mode?: CoachMode;
  contextUsed?: string;
  card?: ChatMessageCard;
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
        createdAt: { type: Date, default: () => new Date() },
      },
    ],
    default: [],
  })
  messages: ChatMessageItem[];
}

export const ChatThreadSchema = SchemaFactory.createForClass(ChatThread);
