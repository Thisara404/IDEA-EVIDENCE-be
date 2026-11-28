import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type FrameworkRecommendationDocument = HydratedDocument<FrameworkRecommendation>;

@Schema({ timestamps: true })
export class FrameworkRecommendation {
  @Prop({ type: Types.ObjectId, ref: 'IdeaProject', required: true, index: true })
  projectId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Framework', required: true })
  frameworkId: Types.ObjectId;

  @Prop({ required: true })
  frameworkSlug: string;

  @Prop({ required: true })
  frameworkName: string;

  @Prop({ required: true, default: 1 })
  frameworkVersion: number;

  @Prop({ required: true, default: 80 })
  matchScore: number;

  @Prop({ required: true })
  deterministicRationale: string;

  @Prop({ required: true })
  aiAdaptedGuidance: string;

  @Prop({ type: [String], default: [] })
  tailoredSteps: string[];

  @Prop({
    required: true,
    enum: ['recommended', 'accepted', 'rejected'],
    default: 'recommended',
  })
  status: 'recommended' | 'accepted' | 'rejected';
}

export const FrameworkRecommendationSchema =
  SchemaFactory.createForClass(FrameworkRecommendation);
