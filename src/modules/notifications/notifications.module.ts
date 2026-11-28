import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  EmailNotificationLog,
  EmailNotificationLogSchema,
  OnboardingSurvey,
  OnboardingSurveySchema,
  User,
  UserSchema,
} from '../../schemas';
import { DropoffEmailService } from './dropoff-email.service';
import { NotificationsController } from './notifications.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: OnboardingSurvey.name, schema: OnboardingSurveySchema },
      { name: User.name, schema: UserSchema },
      { name: EmailNotificationLog.name, schema: EmailNotificationLogSchema },
    ]),
  ],
  controllers: [NotificationsController],
  providers: [DropoffEmailService],
  exports: [DropoffEmailService],
})
export class NotificationsModule {}
