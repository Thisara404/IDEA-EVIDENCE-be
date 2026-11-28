import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type EmailNotificationLogDocument =
  HydratedDocument<EmailNotificationLog>;

@Schema({ timestamps: true })
export class EmailNotificationLog {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ required: true })
  recipientEmail: string;

  @Prop({ required: true })
  recipientName: string;

  @Prop({ required: true })
  subject: string;

  @Prop({ required: true })
  stoppedAtStep: string;

  @Prop({ required: true })
  completionPercentage: number;

  @Prop({ required: true })
  resumeUrl: string;

  @Prop({ required: true })
  provider: 'resend' | 'sendgrid' | 'local_outbox';

  @Prop({ required: true, enum: ['sent', 'logged_locally', 'failed'] })
  deliveryStatus: 'sent' | 'logged_locally' | 'failed';

  @Prop({ required: true })
  htmlPreview: string;
}

export const EmailNotificationLogSchema =
  SchemaFactory.createForClass(EmailNotificationLog);
