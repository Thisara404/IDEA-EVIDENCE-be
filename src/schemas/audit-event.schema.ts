import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export type AuditEventDocument = HydratedDocument<AuditEvent>;

@Schema({ timestamps: true })
export class AuditEvent {
  @Prop({ type: Types.ObjectId, ref: 'IdeaProject', required: true, index: true })
  projectId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ required: true })
  entityType: 'experiment' | 'hypothesis' | 'decision' | 'brief' | 'project';

  @Prop({ required: true })
  entityId: string;

  @Prop({ required: true })
  action: string;

  @Prop({ type: Object, default: {} })
  previousValue: Record<string, any>;

  @Prop({ type: Object, default: {} })
  newValue: Record<string, any>;

  @Prop({ default: '' })
  reason: string;
}

export const AuditEventSchema = SchemaFactory.createForClass(AuditEvent);
