import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type ExperimentTemplateDocument = HydratedDocument<ExperimentTemplate>;

@Schema({ timestamps: true })
export class ExperimentTemplate {
  @Prop({ required: true, unique: true, trim: true })
  slug: string;

  @Prop({ required: true, default: 1 })
  version: number;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true })
  description: string;

  @Prop({ type: [String], default: [] })
  bestForDimensions: string[];

  @Prop({ required: true })
  defaultObjectivePrompt: string;

  @Prop({ required: true })
  participantGuidance: string;

  @Prop({ type: [String], default: [] })
  defaultExecutionSteps: string[];

  @Prop({ type: [String], default: [] })
  sampleQuestionsOrTasks: string[];

  @Prop({ type: [String], default: [] })
  suggestedMetrics: string[];

  @Prop({ required: true })
  defaultSuccessCriteriaTemplate: string;

  @Prop({ required: true })
  requiredEvidenceGuidance: string;

  @Prop({ enum: ['low', 'medium', 'high'], default: 'medium' })
  typicalEffort: 'low' | 'medium' | 'high';

  @Prop({ default: true })
  isActive: boolean;
}

export const ExperimentTemplateSchema = SchemaFactory.createForClass(ExperimentTemplate);
