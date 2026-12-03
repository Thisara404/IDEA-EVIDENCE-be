import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type IdeaProjectDocument = HydratedDocument<IdeaProject>;

export type BusinessCategory =
  | 'software'
  | 'physical_product'
  | 'service'
  | 'marketplace'
  | 'retail'
  | 'other';

export type DevelopmentStage =
  | 'idea'
  | 'problem_discovery'
  | 'solution_validation'
  | 'mvp_testing'
  | 'early_traction';

@Schema({ timestamps: true })
export class IdeaProject {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  ownerId: Types.ObjectId;

  @Prop({ required: true, trim: true })
  title: string;

  @Prop({ required: true, trim: true })
  shortSummary: string;

  @Prop({
    required: true,
    enum: ['software', 'physical_product', 'service', 'marketplace', 'retail', 'other'],
    default: 'software',
  })
  category: BusinessCategory;

  @Prop({
    required: true,
    enum: ['idea', 'problem_discovery', 'solution_validation', 'mvp_testing', 'early_traction'],
    default: 'idea',
  })
  stage: DevelopmentStage;

  @Prop({ default: 'active', enum: ['active', 'archived'] })
  status: 'active' | 'archived';

  @Prop({ default: 1 })
  currentStep: number;

  @Prop({ type: Object, default: {} })
  scorecard: Record<string, Record<string, { score: number; verified: boolean }>>;
}

export const IdeaProjectSchema = SchemaFactory.createForClass(IdeaProject);
