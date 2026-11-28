import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type HypothesisDocument = HydratedDocument<Hypothesis>;
export type HypothesisDimension = 'desirability' | 'feasibility' | 'viability';
export type RiskLevel = 'low' | 'medium' | 'high';
export type HypothesisStatus =
  | 'untested'
  | 'testing'
  | 'supported'
  | 'contradicted'
  | 'inconclusive';

export function computeRiskScore(impact: RiskLevel, uncertainty: RiskLevel): number {
  const weights: Record<RiskLevel, number> = { low: 1, medium: 2, high: 3 };
  return (weights[impact] || 2) * (weights[uncertainty] || 2);
}

@Schema({ timestamps: true })
export class Hypothesis {
  @Prop({ type: Types.ObjectId, ref: 'IdeaProject', required: true, index: true })
  projectId: Types.ObjectId;

  @Prop({ required: true, trim: true })
  statement: string;

  @Prop({ required: true, enum: ['desirability', 'feasibility', 'viability'] })
  dimension: HypothesisDimension;

  @Prop({ required: true, enum: ['low', 'medium', 'high'], default: 'high' })
  impact: RiskLevel;

  @Prop({ required: true, enum: ['low', 'medium', 'high'], default: 'high' })
  uncertainty: RiskLevel;

  @Prop({ required: true, default: 9 })
  riskScore: number;

  @Prop({ default: '' })
  recommendedTestMethod: string;

  @Prop({ default: '' })
  successCriterion: string;

  @Prop({
    required: true,
    enum: ['untested', 'testing', 'supported', 'contradicted', 'inconclusive'],
    default: 'untested',
  })
  status: HypothesisStatus;

  @Prop({ default: 'founder_created', enum: ['ai_suggested', 'founder_created'] })
  origin: 'ai_suggested' | 'founder_created';
}

export const HypothesisSchema = SchemaFactory.createForClass(Hypothesis);
