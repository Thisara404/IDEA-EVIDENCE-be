import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  AuditEvent,
  AuditEventSchema,
  Evidence,
  EvidenceSchema,
  Experiment,
  ExperimentResult,
  ExperimentResultSchema,
  ExperimentSchema,
  ExperimentTemplate,
  ExperimentTemplateSchema,
  Hypothesis,
  HypothesisSchema,
} from '../../schemas';
import { ProjectsModule } from '../projects/projects.module';
import { ExperimentsController } from './experiments.controller';
import { ExperimentsService } from './experiments.service';

@Module({
  imports: [
    ProjectsModule,
    MongooseModule.forFeature([
      { name: Experiment.name, schema: ExperimentSchema },
      { name: ExperimentTemplate.name, schema: ExperimentTemplateSchema },
      { name: Hypothesis.name, schema: HypothesisSchema },
      { name: Evidence.name, schema: EvidenceSchema },
      { name: ExperimentResult.name, schema: ExperimentResultSchema },
      { name: AuditEvent.name, schema: AuditEventSchema },
    ]),
  ],
  controllers: [ExperimentsController],
  providers: [ExperimentsService],
  exports: [ExperimentsService],
})
export class ExperimentsModule {}
