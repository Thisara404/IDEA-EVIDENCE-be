import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ExperimentResultDocument = HydratedDocument<ExperimentResult>;

@Schema({ timestamps: true })
export class ExperimentResult {
  @Prop({ type: Types.ObjectId, ref: 'IdeaProject', required: true, index: true })
  projectId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Experiment', required: true, index: true })
  experimentId: Types.ObjectId;

  @Prop({ default: 0 })
  respondentCount: number;

  @Prop({ type: [String], default: [] })
  verifiedObservations: string[];

  @Prop({ type: [String], default: [] })
  aiInterpretations: string[];

  @Prop({ type: [String], default: [] })
  conflictingFindings: string[];

  @Prop({ type: [String], default: [] })
  remainingUncertainties: string[];

  @Prop({ type: [{ type: Types.ObjectId, ref: 'Evidence' }], default: [] })
  linkedEvidenceIds: Types.ObjectId[];

  @Prop({
    enum: ['supported', 'contradicted', 'inconclusive'],
    default: 'inconclusive',
  })
  recommendedOutcome: 'supported' | 'contradicted' | 'inconclusive';
}

export const ExperimentResultSchema = SchemaFactory.createForClass(ExperimentResult);
