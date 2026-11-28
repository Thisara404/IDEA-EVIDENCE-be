import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type OnboardingSurveyDocument = HydratedDocument<OnboardingSurvey>;

export interface SurveyAnswerItem {
  questionId: string;
  questionPrompt: string;
  selectedOptionId: string;
  answerText: string;
  isCustomInput: boolean;
  answeredAt: Date;
}

@Schema({ timestamps: true })
export class OnboardingSurvey {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, unique: true, index: true })
  userId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'IdeaProject', index: true })
  projectId?: Types.ObjectId;

  @Prop({ default: '' })
  initialChatPrompt: string;

  @Prop({
    default: 'in_progress',
    enum: ['not_started', 'in_progress', 'completed'],
  })
  status: 'not_started' | 'in_progress' | 'completed';

  @Prop({ default: false })
  isMinimizedToCorner: boolean;

  @Prop({ default: 'founder_starting_point' })
  currentQuestionId: string;

  @Prop({ type: [String], default: ['founder_starting_point'] })
  visitedNodeHistory: string[];

  @Prop({ default: 1 })
  currentStepIndex: number;

  @Prop({ default: 11 })
  estimatedTotalSteps: number;

  @Prop({ default: 5 })
  completionPercentage: number;

  @Prop({
    type: [
      {
        questionId: { type: String, required: true },
        questionPrompt: { type: String, required: true },
        selectedOptionId: { type: String, required: true },
        answerText: { type: String, required: true },
        isCustomInput: { type: Boolean, default: false },
        answeredAt: { type: Date, default: () => new Date() },
      },
    ],
    default: [],
  })
  answers: SurveyAnswerItem[];

  @Prop({ type: Object, default: {} })
  dynamicContext: Record<string, any>;

  @Prop({ default: '' })
  synthesizedMission: string;

  @Prop({ default: () => new Date(), index: true })
  lastActiveAt: Date;

  @Prop({
    default: 'none',
    enum: ['none', 'reminder_1_sent', 'reminder_2_sent', 'completed'],
  })
  dropOffEmailStatus: 'none' | 'reminder_1_sent' | 'reminder_2_sent' | 'completed';

  @Prop()
  lastReminderSentAt?: Date;
}

export const OnboardingSurveySchema =
  SchemaFactory.createForClass(OnboardingSurvey);
