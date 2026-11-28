import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type FrameworkDocument = HydratedDocument<Framework>;

@Schema({ timestamps: true })
export class Framework {
  @Prop({ required: true, unique: true, trim: true })
  slug: string;

  @Prop({ required: true, default: 1 })
  version: number;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true })
  summary: string;

  @Prop({ required: true })
  purpose: string;

  @Prop({ required: true })
  whenToUse: string;

  @Prop({ type: [String], default: [] })
  targetDimensions: string[]; // 'desirability' | 'feasibility' | 'viability'

  @Prop({ type: [String], default: [] })
  applicableStages: string[];

  @Prop({ type: [String], default: [] })
  applicableCategories: string[];

  @Prop({ type: [String], default: [] })
  actionableSteps: string[];

  @Prop({ type: [String], default: [] })
  limitations: string[];

  @Prop({ type: [String], default: [] })
  references: string[];

  @Prop({ default: true })
  isActive: boolean;
}

export const FrameworkSchema = SchemaFactory.createForClass(Framework);
