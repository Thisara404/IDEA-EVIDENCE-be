import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  FounderProfile,
  FounderProfileSchema,
  Hypothesis,
  HypothesisSchema,
  IdeaBrief,
  IdeaBriefSchema,
  IdeaProject,
  IdeaProjectSchema,
  OnboardingSurvey,
  OnboardingSurveySchema,
  SurveyNodeOverride,
  SurveyNodeOverrideSchema,
  SurveyTreeVersion,
  SurveyTreeVersionSchema,
  User,
  UserSchema,
} from '../../schemas';
import { MethodologyModule } from '../methodology/methodology.module';
import { OnboardingController } from './onboarding.controller';
import { OnboardingService } from './onboarding.service';

@Module({
  imports: [
    MethodologyModule,
    MongooseModule.forFeature([
      { name: OnboardingSurvey.name, schema: OnboardingSurveySchema },
      { name: SurveyNodeOverride.name, schema: SurveyNodeOverrideSchema },
      { name: SurveyTreeVersion.name, schema: SurveyTreeVersionSchema },
      { name: User.name, schema: UserSchema },
      { name: FounderProfile.name, schema: FounderProfileSchema },
      { name: IdeaProject.name, schema: IdeaProjectSchema },
      { name: IdeaBrief.name, schema: IdeaBriefSchema },
      { name: Hypothesis.name, schema: HypothesisSchema },
    ]),
  ],
  controllers: [OnboardingController],
  providers: [OnboardingService],
  exports: [OnboardingService],
})
export class OnboardingModule {}
