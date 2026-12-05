import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type SurveyTreeVersionDocument = HydratedDocument<SurveyTreeVersion>;
export type SurveyTreeChangeType =
  | 'seed'
  | 'json_import'
  | 'question_edit'
  | 'question_reset'
  | 'version_restore';

@Schema({ timestamps: true })
export class SurveyTreeVersion {
  @Prop({ required: true, unique: true, index: true })
  versionNumber: number;

  @Prop({ required: true, trim: true })
  versionTag: string;

  @Prop({
    required: true,
    enum: ['seed', 'json_import', 'question_edit', 'question_reset', 'version_restore'],
  })
  changeType: SurveyTreeChangeType;

  @Prop({ default: '', trim: true })
  summary: string;

  @Prop({ type: [String], default: [] })
  changedNodeIds: string[];

  @Prop({
    type: Object,
    default: () => ({ added: [], modified: [], removed: [] }),
  })
  diff: {
    added: string[];
    modified: string[];
    removed: string[];
  };

  @Prop({ required: true, default: 'founder_starting_point', trim: true })
  entryNodeId: string;

  @Prop({ type: [Object], required: true })
  nodes: Record<string, any>[];

  @Prop({ default: '' })
  createdByEmail: string;

  @Prop({ default: '' })
  createdByName: string;

  @Prop({ default: false, index: true })
  isActive: boolean;
}

export const SurveyTreeVersionSchema =
  SchemaFactory.createForClass(SurveyTreeVersion);
