import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type FounderProfileDocument = HydratedDocument<FounderProfile>;
export type ExperienceMode = 'beginner' | 'advanced';

@Schema({ timestamps: true })
export class FounderProfile {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, unique: true, index: true })
  userId: Types.ObjectId;

  @Prop({ required: true, enum: ['beginner', 'advanced'], default: 'beginner' })
  experienceMode: ExperienceMode;

  @Prop({ type: [String], default: [] })
  founderGoals: string[];

  @Prop({ default: '' })
  industryBackground: string;

  @Prop({ default: '' })
  careerRole: string;

  @Prop({ default: '' })
  company: string;

  @Prop({ default: '' })
  phoneNumber: string;

  @Prop({ default: '' })
  address: string;

  @Prop({ default: '' })
  domain: string;

  @Prop({ default: '' })
  educationBackground: string;

  @Prop({ default: '' })
  pastProjects: string;

  @Prop({ default: '' })
  yearsExperience: string;

  @Prop({ default: '' })
  linkedinOrWebsite: string;

  @Prop({ default: false })
  profileCompleted: boolean;

  @Prop({ default: false })
  profilePromptDismissed: boolean;

  @Prop({ default: true })
  onboardingCompleted: boolean;
}

export const FounderProfileSchema = SchemaFactory.createForClass(FounderProfile);
