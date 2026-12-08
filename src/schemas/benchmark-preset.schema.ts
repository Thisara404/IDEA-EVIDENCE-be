import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

export type BenchmarkPresetDocument = HydratedDocument<BenchmarkPreset>;

export interface BenchmarkDimsMap {
  problem: number;
  market: number;
  readiness: number;
  monetization: number;
  founder: number;
}

@Schema({ timestamps: true })
export class BenchmarkPreset {
  @Prop({ required: true, unique: true, trim: true })
  slug: string;

  @Prop({ required: true, trim: true })
  name: string;

  @Prop({ required: true, enum: ['it', 'non_it'], default: 'non_it' })
  group: 'it' | 'non_it';

  @Prop({ default: '', trim: true })
  categoryTag: string;

  @Prop({ default: '', trim: true })
  notes: string;

  @Prop({ type: [String], default: [] })
  sources: string[];

  @Prop({
    type: {
      problem: { type: Number, required: true },
      market: { type: Number, required: true },
      readiness: { type: Number, required: true },
      monetization: { type: Number, required: true },
      founder: { type: Number, required: true },
    },
    required: true,
  })
  dims: BenchmarkDimsMap;

  @Prop({ required: true })
  totalPercent: number;

  @Prop({ default: false })
  isDefault: boolean;

  @Prop({ default: 0 })
  sortOrder: number;

  @Prop({ default: true })
  isActive: boolean;
}

export const BenchmarkPresetSchema =
  SchemaFactory.createForClass(BenchmarkPreset);
