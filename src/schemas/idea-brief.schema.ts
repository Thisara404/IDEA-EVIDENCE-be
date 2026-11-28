import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type IdeaBriefDocument = HydratedDocument<IdeaBrief>;

export interface ClarificationQaItem {
  question: string;
  answer: string;
  rationale?: string;
  askedAt: Date;
}

@Schema({ timestamps: true })
export class IdeaBrief {
  @Prop({ type: Types.ObjectId, ref: 'IdeaProject', required: true, unique: true, index: true })
  projectId: Types.ObjectId;

  @Prop({ required: true })
  rawDescription: string;

  @Prop({ default: '' })
  problemStatement: string;

  @Prop({ default: '' })
  targetAudience: string;

  @Prop({ default: '' })
  targetMarket: string;

  @Prop({ default: '' })
  valueProposition: string;

  @Prop({ default: '' })
  existingAlternatives: string;

  @Prop({ default: '' })
  revenueHypothesis: string;

  @Prop({ default: '' })
  keyConstraints: string;

  @Prop({
    type: [
      {
        question: { type: String, required: true },
        answer: { type: String, default: '' },
        rationale: { type: String, default: '' },
        askedAt: { type: Date, default: () => new Date() },
      },
    ],
    default: [],
  })
  clarificationQa: ClarificationQaItem[];

  @Prop({ default: 1 })
  version: number;
}

export const IdeaBriefSchema = SchemaFactory.createForClass(IdeaBrief);
