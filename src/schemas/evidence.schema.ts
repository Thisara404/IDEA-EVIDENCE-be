import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type EvidenceDocument = HydratedDocument<Evidence>;

export type EvidenceOriginType =
  | 'participant_observation'
  | 'quantitative_measurement'
  | 'external_research'
  | 'founder_prediction'
  | 'ai_statement';

export const VERIFIED_EVIDENCE_ORIGINS: EvidenceOriginType[] = [
  'participant_observation',
  'quantitative_measurement',
  'external_research',
];

export function isOriginVerified(originType: EvidenceOriginType): boolean {
  return VERIFIED_EVIDENCE_ORIGINS.includes(originType);
}

@Schema({ timestamps: true })
export class Evidence {
  @Prop({ type: Types.ObjectId, ref: 'IdeaProject', required: true, index: true })
  projectId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Experiment', index: true })
  experimentId?: Types.ObjectId;

  @Prop({ type: [{ type: Types.ObjectId, ref: 'Hypothesis' }], required: true })
  hypothesisIds: Types.ObjectId[];

  @Prop({
    required: true,
    enum: [
      'participant_observation',
      'quantitative_measurement',
      'external_research',
      'founder_prediction',
      'ai_statement',
    ],
  })
  originType: EvidenceOriginType;

  @Prop({ required: true })
  isVerifiedEvidence: boolean;

  @Prop({
    required: true,
    enum: ['supports', 'contradicts', 'neutral'],
    default: 'neutral',
  })
  direction: 'supports' | 'contradicts' | 'neutral';

  @Prop({ required: true, trim: true })
  title: string;

  @Prop({ required: true })
  findings: string;

  @Prop({ default: '' })
  directQuotesOrMetrics: string;

  @Prop({ default: '' })
  sourceReference: string;

  @Prop({ default: 0 })
  participantCount: number;

  @Prop({ default: '' })
  limitations: string;

  @Prop({ default: () => new Date() })
  observedAt: Date;
}

export const EvidenceSchema = SchemaFactory.createForClass(Evidence);
