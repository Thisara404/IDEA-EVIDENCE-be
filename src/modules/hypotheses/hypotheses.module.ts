import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  AuditEvent,
  AuditEventSchema,
  Evidence,
  EvidenceSchema,
  Hypothesis,
  HypothesisSchema,
} from '../../schemas';
import { ProjectsModule } from '../projects/projects.module';
import { HypothesesController } from './hypotheses.controller';
import { HypothesesService } from './hypotheses.service';

@Module({
  imports: [
    ProjectsModule,
    MongooseModule.forFeature([
      { name: Hypothesis.name, schema: HypothesisSchema },
      { name: Evidence.name, schema: EvidenceSchema },
      { name: AuditEvent.name, schema: AuditEventSchema },
    ]),
  ],
  controllers: [HypothesesController],
  providers: [HypothesesService],
  exports: [HypothesesService],
})
export class HypothesesModule {}
