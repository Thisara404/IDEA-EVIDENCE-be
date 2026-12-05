import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SurveyNodeOverrideDocument = HydratedDocument<SurveyNodeOverride>;

@Schema({ timestamps: true })
export class SurveyNodeOverride {
  @Prop({ required: true, unique: true, trim: true })
  nodeId: string;

  @Prop({ type: Object, required: true })
  node: Record<string, any>;
}

export const SurveyNodeOverrideSchema =
  SchemaFactory.createForClass(SurveyNodeOverride);
