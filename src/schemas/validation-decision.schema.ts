import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ValidationDecisionDocument = HydratedDocument<ValidationDecision>;
export type DecisionOutcome = 'proceed' | 'pivot' | 'test_further' | 'stop';

@Schema({ timestamps: true })
export class ValidationDecision {
  @Prop({ type: Types.ObjectId, ref: 'IdeaProject', required: true, index: true })
  projectId: Types.ObjectId;

  @Prop({
    required: true,
    enum: ['proceed', 'pivot', 'test_further', 'stop'],
  })
  outcome: DecisionOutcome;

  @Prop({
    required: true,
    enum: ['proceed', 'pivot', 'test_further', 'stop'],
  })
  systemRecommendation: DecisionOutcome;

  @Prop({ required: true })
  systemRationale: string;

  @Prop({ required: true })
  founderRationale: string;

  @Prop({ type: [String], default: [] })
  recommendedNextActions: string[];

  @Prop({ type: [{ type: Types.ObjectId, ref: 'Hypothesis' }], default: [] })
  linkedHypothesisIds: Types.ObjectId[];

  @Prop({ type: [{ type: Types.ObjectId, ref: 'Evidence' }], default: [] })
  linkedEvidenceIds: Types.ObjectId[];

  @Prop({ type: Object, default: {} })
  snapshotSummary: Record<string, any>;

  @Prop({ default: () => new Date() })
  decidedAt: Date;
}

export const ValidationDecisionSchema = SchemaFactory.createForClass(ValidationDecision);
