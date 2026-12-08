import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type BenchmarkVersionDocument = HydratedDocument<BenchmarkVersion>;

export type BenchmarkVersionChangeType =
  | 'seed'
  | 'json_import'
  | 'set_default'
  | 'benchmark_delete'
  | 'reset_defaults'
  | 'version_restore';

export type BenchmarkVersionScope = 'all' | 'it' | 'non_it';

@Schema({ timestamps: true })
export class BenchmarkVersion {
  @Prop({ required: true, unique: true, index: true })
  versionNumber: number;

  @Prop({ required: true, trim: true })
  versionTag: string;

  @Prop({
    required: true,
    enum: [
      'seed',
      'json_import',
      'set_default',
      'benchmark_delete',
      'reset_defaults',
      'version_restore',
    ],
  })
  changeType: BenchmarkVersionChangeType;

  @Prop({
    required: true,
    enum: ['all', 'it', 'non_it'],
    default: 'all',
  })
  scope: BenchmarkVersionScope;

  @Prop({ default: '', trim: true })
  summary: string;

  @Prop({
    type: Object,
    default: () => ({ added: [], modified: [], removed: [] }),
  })
  diff: {
    added: string[];
    modified: string[];
    removed: string[];
  };

  @Prop({ default: 0 })
  itCount: number;

  @Prop({ default: 0 })
  nonItCount: number;

  @Prop({ default: 0 })
  totalCount: number;

  @Prop({ type: [Object], required: true })
  benchmarks: Record<string, any>[];

  @Prop({ default: '' })
  createdByEmail: string;

  @Prop({ default: '' })
  createdByName: string;

  @Prop({ default: false, index: true })
  isActive: boolean;
}

export const BenchmarkVersionSchema =
  SchemaFactory.createForClass(BenchmarkVersion);
