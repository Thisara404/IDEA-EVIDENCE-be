import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  AIInteraction,
  AIInteractionSchema,
  ChatThread,
  ChatThreadSchema,
  Evidence,
  EvidenceSchema,
  ExperimentTemplate,
  ExperimentTemplateSchema,
  Hypothesis,
  HypothesisSchema,
  IdeaBrief,
  IdeaBriefSchema,
  IdeaProject,
  IdeaProjectSchema,
} from '../../schemas';
import { DecisionsModule } from '../decisions/decisions.module';
import { EvidenceModule } from '../evidence/evidence.module';
import { ExperimentsModule } from '../experiments/experiments.module';
import { HypothesesModule } from '../hypotheses/hypotheses.module';
import { MethodologyModule } from '../methodology/methodology.module';
import { OnboardingModule } from '../onboarding/onboarding.module';
import { ProjectsModule } from '../projects/projects.module';
import { CoachAgentService } from './agent/coach-agent.service';
import { CoachToolsService } from './agent/coach-tools.service';
import { GeminiClient } from './agent/gemini.client';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

@Module({
  imports: [
    ProjectsModule,
    HypothesesModule,
    ExperimentsModule,
    EvidenceModule,
    DecisionsModule,
    MethodologyModule,
    OnboardingModule,
    MongooseModule.forFeature([
      { name: ChatThread.name, schema: ChatThreadSchema },
      { name: IdeaProject.name, schema: IdeaProjectSchema },
      { name: IdeaBrief.name, schema: IdeaBriefSchema },
      { name: Hypothesis.name, schema: HypothesisSchema },
      { name: Evidence.name, schema: EvidenceSchema },
      { name: ExperimentTemplate.name, schema: ExperimentTemplateSchema },
      { name: AIInteraction.name, schema: AIInteractionSchema },
    ]),
  ],
  controllers: [ChatController],
  providers: [ChatService, GeminiClient, CoachToolsService, CoachAgentService],
  exports: [ChatService],
})
export class ChatModule {}
