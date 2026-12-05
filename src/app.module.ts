import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { AppController } from './app.controller';
import { AdminModule } from './modules/admin/admin.module';
import { AiModule } from './modules/ai/ai.module';
import { AuthModule } from './modules/auth/auth.module';
import { ChatModule } from './modules/chat/chat.module';
import { DecisionsModule } from './modules/decisions/decisions.module';
import { EvidenceModule } from './modules/evidence/evidence.module';
import { ExperimentsModule } from './modules/experiments/experiments.module';
import { HypothesesModule } from './modules/hypotheses/hypotheses.module';
import { MethodologyModule } from './modules/methodology/methodology.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { ProjectsModule } from './modules/projects/projects.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    MongooseModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        uri: configService.get<string>(
          'MONGODB_URI',
          'mongodb://127.0.0.1:27017/idea_evidence',
        ),
      }),
    }),
    AuthModule,
    ProjectsModule,
    AiModule,
    HypothesesModule,
    MethodologyModule,
    ExperimentsModule,
    EvidenceModule,
    DecisionsModule,
    OnboardingModule,
    NotificationsModule,
    ChatModule,
    AdminModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
