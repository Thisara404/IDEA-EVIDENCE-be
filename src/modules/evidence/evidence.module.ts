import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Evidence,
  EvidenceSchema,
  Hypothesis,
  HypothesisSchema,
  IdeaProject,
  IdeaProjectSchema,
} from '../../schemas';
import { ProjectsModule } from '../projects/projects.module';
import { EvidenceController } from './evidence.controller';
import { EvidenceService } from './evidence.service';

@Module({
  imports: [
    ProjectsModule,
    MongooseModule.forFeature([
      { name: Evidence.name, schema: EvidenceSchema },
      { name: Hypothesis.name, schema: HypothesisSchema },
      { name: IdeaProject.name, schema: IdeaProjectSchema },
    ]),
  ],
  controllers: [EvidenceController],
  providers: [EvidenceService],
  exports: [EvidenceService],
})
export class EvidenceModule {}
