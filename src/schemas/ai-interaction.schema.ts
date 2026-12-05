import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type AIInteractionDocument = HydratedDocument<AIInteraction>;

export type AITaskType =
  | 'discovery_questions'
  | 'brief_synthesis'
  | 'framework_adaptation'
  | 'experiment_draft'
  | 'evidence_analysis'
  | 'decision_summary'
  | 'coach_agent';

@Schema({ timestamps: true })
export class AIInteraction {
  // Optional: coach agent turns can happen before any workspace exists (new-idea discovery).
  @Prop({ type: Types.ObjectId, ref: 'IdeaProject', index: true })
  projectId?: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId: Types.ObjectId;

  @Prop({
    required: true,
    enum: [
      'discovery_questions',
      'brief_synthesis',
      'framework_adaptation',
      'experiment_draft',
      'evidence_analysis',
      'decision_summary',
      'coach_agent',
    ],
  })
  taskType: AITaskType;

  @Prop({ required: true })
  provider: 'gemini' | 'deterministic_fallback';

  @Prop({ required: true })
  modelName: string;

  @Prop({ default: 0 })
  latencyMs: number;

  @Prop({ default: false })
  fallbackUsed: boolean;

  @Prop({ type: Object, default: {} })
  structuredOutputSummary: Record<string, any>;
}

export const AIInteractionSchema = SchemaFactory.createForClass(AIInteraction);
