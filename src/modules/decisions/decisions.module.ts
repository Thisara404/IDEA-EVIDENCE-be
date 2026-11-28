import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  AuditEvent,
  AuditEventSchema,
  Evidence,
  EvidenceSchema,
  Experiment,
  ExperimentSchema,
  FrameworkRecommendation,
  FrameworkRecommendationSchema,
  Hypothesis,
  HypothesisSchema,
  ValidationDecision,
  ValidationDecisionSchema,
} from '../../schemas';
import { ProjectsModule } from '../projects/projects.module';
import { DecisionsController } from './decisions.controller';
import { DecisionsService } from './decisions.service';

@Module({
  imports: [
    ProjectsModule,
    MongooseModule.forFeature([
      { name: Hypothesis.name, schema: HypothesisSchema },
      { name: Experiment.name, schema: ExperimentSchema },
      { name: Evidence.name, schema: EvidenceSchema },
      { name: FrameworkRecommendation.name, schema: FrameworkRecommendationSchema },
      { name: ValidationDecision.name, schema: ValidationDecisionSchema },
      { name: AuditEvent.name, schema: AuditEventSchema },
    ]),
  ],
  controllers: [DecisionsController],
  providers: [DecisionsService],
  exports: [DecisionsService],
})
export class DecisionsModule {}
