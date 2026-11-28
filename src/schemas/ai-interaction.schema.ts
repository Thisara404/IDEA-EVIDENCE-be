import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type AIInteractionDocument = HydratedDocument<AIInteraction>;

export type AITaskType =
  | 'discovery_questions'
  | 'brief_synthesis'
  | 'framework_adaptation'
  | 'experiment_draft'
  | 'evidence_analysis'
  | 'decision_summary';

@Schema({ timestamps: true })
export class AIInteraction {
  @Prop({ type: Types.ObjectId, ref: 'IdeaProject', required: true, index: true })
  projectId: Types.ObjectId;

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
