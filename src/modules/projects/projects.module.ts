import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  AIInteraction,
  AIInteractionSchema,
  AuditEvent,
  AuditEventSchema,
  Evidence,
  EvidenceSchema,
  Experiment,
  ExperimentResult,
  ExperimentResultSchema,
  ExperimentSchema,
  FrameworkRecommendation,
  FrameworkRecommendationSchema,
  Hypothesis,
  HypothesisSchema,
  IdeaBrief,
  IdeaBriefSchema,
  IdeaProject,
  IdeaProjectSchema,
  ValidationDecision,
  ValidationDecisionSchema,
} from '../../schemas';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: IdeaProject.name, schema: IdeaProjectSchema },
      { name: IdeaBrief.name, schema: IdeaBriefSchema },
      { name: Hypothesis.name, schema: HypothesisSchema },
      { name: FrameworkRecommendation.name, schema: FrameworkRecommendationSchema },
      { name: Experiment.name, schema: ExperimentSchema },
      { name: ExperimentResult.name, schema: ExperimentResultSchema },
      { name: Evidence.name, schema: EvidenceSchema },
      { name: ValidationDecision.name, schema: ValidationDecisionSchema },
      { name: AIInteraction.name, schema: AIInteractionSchema },
      { name: AuditEvent.name, schema: AuditEventSchema },
    ]),
  ],
  controllers: [ProjectsController],
  providers: [ProjectsService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
