import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  BenchmarkPreset,
  BenchmarkPresetSchema,
  ExperimentTemplate,
  ExperimentTemplateSchema,
  Framework,
  FrameworkRecommendation,
  FrameworkRecommendationSchema,
  FrameworkSchema,
  Hypothesis,
  HypothesisSchema,
} from '../../schemas';
import { ProjectsModule } from '../projects/projects.module';
import { MethodologyController } from './methodology.controller';
import { MethodologyService } from './methodology.service';

@Module({
  imports: [
    ProjectsModule,
    MongooseModule.forFeature([
      { name: BenchmarkPreset.name, schema: BenchmarkPresetSchema },
      { name: Framework.name, schema: FrameworkSchema },
      { name: FrameworkRecommendation.name, schema: FrameworkRecommendationSchema },
      { name: ExperimentTemplate.name, schema: ExperimentTemplateSchema },
      { name: Hypothesis.name, schema: HypothesisSchema },
    ]),
  ],
  controllers: [MethodologyController],
  providers: [MethodologyService],
  exports: [MethodologyService],
})
export class MethodologyModule {}
