import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ChatThread,
  ChatThreadSchema,
  Evidence,
  EvidenceSchema,
  FounderProfile,
  FounderProfileSchema,
  IdeaProject,
  IdeaProjectSchema,
  OnboardingSurvey,
  OnboardingSurveySchema,
  User,
  UserSchema,
} from '../../schemas';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: FounderProfile.name, schema: FounderProfileSchema },
      { name: IdeaProject.name, schema: IdeaProjectSchema },
      { name: Evidence.name, schema: EvidenceSchema },
      { name: ChatThread.name, schema: ChatThreadSchema },
      { name: OnboardingSurvey.name, schema: OnboardingSurveySchema },
    ]),
  ],
  controllers: [AdminController],
  providers: [AdminService],
})
export class AdminModule {}
