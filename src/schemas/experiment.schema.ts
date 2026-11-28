import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type ExperimentDocument = HydratedDocument<Experiment>;
export type ExperimentStatus = 'draft' | 'ready' | 'in_progress' | 'completed';

@Schema({ timestamps: true })
export class Experiment {
  @Prop({ type: Types.ObjectId, ref: 'IdeaProject', required: true, index: true })
  projectId: Types.ObjectId;

  @Prop({ type: [{ type: Types.ObjectId, ref: 'Hypothesis' }], required: true })
  hypothesisIds: Types.ObjectId[];

  @Prop({ required: true })
  templateSlug: string;

  @Prop({ required: true, default: 1 })
  templateVersion: number;

  @Prop({ required: true, trim: true })
  title: string;

  @Prop({ required: true })
  objective: string;

  @Prop({ required: true })
  targetParticipants: string;

  @Prop({ type: [String], default: [] })
  executionSteps: string[];

  @Prop({ type: [String], default: [] })
  interviewOrTaskPrompts: string[];

  @Prop({ type: [String], default: [] })
  metrics: string[];

  @Prop({ required: true })
  successCriteria: string;

  @Prop({ default: '' })
  requiredEvidence: string;

  @Prop({ enum: ['low', 'medium', 'high'], default: 'medium' })
  effortLevel: 'low' | 'medium' | 'high';

  @Prop({
    enum: ['draft', 'ready', 'in_progress', 'completed'],
    default: 'draft',
  })
  status: ExperimentStatus;

  @Prop({ default: false })
  criteriaModifiedAfterStart: boolean;

  @Prop()
  startedAt?: Date;

  @Prop()
  completedAt?: Date;
}

export const ExperimentSchema = SchemaFactory.createForClass(Experiment);
