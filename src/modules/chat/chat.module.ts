import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ChatThread,
  ChatThreadSchema,
  Evidence,
  EvidenceSchema,
  Hypothesis,
  HypothesisSchema,
  IdeaBrief,
  IdeaBriefSchema,
  IdeaProject,
  IdeaProjectSchema,
} from '../../schemas';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ChatThread.name, schema: ChatThreadSchema },
      { name: IdeaProject.name, schema: IdeaProjectSchema },
      { name: IdeaBrief.name, schema: IdeaBriefSchema },
      { name: Hypothesis.name, schema: HypothesisSchema },
      { name: Evidence.name, schema: EvidenceSchema },
    ]),
  ],
  controllers: [ChatController],
  providers: [ChatService],
  exports: [ChatService],
})
export class ChatModule {}
