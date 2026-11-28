import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  AIInteraction,
  AIInteractionSchema,
  Evidence,
  EvidenceSchema,
  ExperimentResult,
  ExperimentResultSchema,
  ExperimentTemplate,
  ExperimentTemplateSchema,
  Hypothesis,
  HypothesisSchema,
} from '../../schemas';
import { ProjectsModule } from '../projects/projects.module';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';

@Module({
  imports: [
    ProjectsModule,
    MongooseModule.forFeature([
      { name: AIInteraction.name, schema: AIInteractionSchema },
      { name: Hypothesis.name, schema: HypothesisSchema },
      { name: ExperimentTemplate.name, schema: ExperimentTemplateSchema },
      { name: Evidence.name, schema: EvidenceSchema },
      { name: ExperimentResult.name, schema: ExperimentResultSchema },
    ]),
  ],
  controllers: [AiController],
  providers: [AiService],
  exports: [AiService],
})
export class AiModule {}
