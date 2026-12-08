import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  BenchmarkDimsMap,
  BenchmarkPreset,
  BenchmarkPresetDocument,
  ExperimentTemplate,
  ExperimentTemplateDocument,
  Framework,
  FrameworkDocument,
  FrameworkRecommendation,
  FrameworkRecommendationDocument,
  Hypothesis,
  HypothesisDocument,
} from '../../schemas';
import { ProjectsService } from '../projects/projects.service';
import {
  INITIAL_EXPERIMENT_TEMPLATES,
  INITIAL_FRAMEWORKS,
} from './methodology-seed.data';

export const DEFAULT_BENCHMARK_PRESETS: Array<{
  slug: string;
  name: string;
  group: 'it' | 'non_it';
  categoryTag: string;
  notes: string;
  sources: string[];
  dims: BenchmarkDimsMap;
  totalPercent: number;
  isDefault: boolean;
  sortOrder: number;
  isActive: boolean;
}> = [
  {
    slug: 'airbnb',
    name: 'Airbnb (2008)',
    group: 'it',
    categoryTag: 'Software & Marketplace',
    notes: 'First 3 paying conference airbed guests + photo-tested hosts in NYC.',
    sources: [],
    dims: { problem: 24, market: 24, readiness: 14, monetization: 18, founder: 14 },
    totalPercent: 94,
    isDefault: true,
    sortOrder: 1,
    isActive: true,
  },
  {
    slug: 'uber',
    name: 'Uber (2009)',
    group: 'it',
    categoryTag: 'Mobile App & Dispatch',
    notes: 'SMS black-car dispatch pilot in San Francisco with repeat rides.',
    sources: [],
    dims: { problem: 24, market: 25, readiness: 15, monetization: 20, founder: 15 },
    totalPercent: 99,
    isDefault: false,
    sortOrder: 2,
    isActive: true,
  },
  {
    slug: 'canva',
    name: 'Canva (2012)',
    group: 'it',
    categoryTag: 'SaaS Product',
    notes: '50,000 waitlist signups and paid FusionBooks yearbook validation.',
    sources: [],
    dims: { problem: 25, market: 25, readiness: 15, monetization: 20, founder: 15 },
    totalPercent: 100,
    isDefault: false,
    sortOrder: 3,
    isActive: true,
  },
  {
    slug: 'starbucks_early',
    name: 'Starbucks (Early Café Store)',
    group: 'non_it',
    categoryTag: 'Retail & F&B',
    notes: 'High repeat foot-traffic validation & premium unit margins at Pike Place.',
    sources: [],
    dims: { problem: 23, market: 23, readiness: 13, monetization: 18, founder: 14 },
    totalPercent: 91,
    isDefault: true,
    sortOrder: 1,
    isActive: true,
  },
  {
    slug: 'chobani_batch',
    name: 'Chobani (First Shelf Batch)',
    group: 'non_it',
    categoryTag: 'Physical Product',
    notes: 'Direct local grocer trial shelves & repeat sell-through proof before scale.',
    sources: [],
    dims: { problem: 23, market: 23, readiness: 14, monetization: 19, founder: 14 },
    totalPercent: 93,
    isDefault: false,
    sortOrder: 2,
    isActive: true,
  },
  {
    slug: 'servicemaster_route',
    name: 'ServiceMaster (Local Service Route)',
    group: 'non_it',
    categoryTag: 'Service & Operations',
    notes: 'Recurring B2B/household service contracts with verifiable retention.',
    sources: [],
    dims: { problem: 22, market: 22, readiness: 13, monetization: 18, founder: 13 },
    totalPercent: 88,
    isDefault: false,
    sortOrder: 3,
    isActive: true,
  },
];

@Injectable()
export class MethodologyService implements OnModuleInit {
  constructor(
    @InjectModel(Framework.name)
    private readonly frameworkModel: Model<FrameworkDocument>,
    @InjectModel(FrameworkRecommendation.name)
    private readonly recommendationModel: Model<FrameworkRecommendationDocument>,
    @InjectModel(ExperimentTemplate.name)
    private readonly templateModel: Model<ExperimentTemplateDocument>,
    @InjectModel(Hypothesis.name)
    private readonly hypothesisModel: Model<HypothesisDocument>,
    private readonly projectsService: ProjectsService,
    @Optional()
    @InjectModel(BenchmarkPreset.name)
    private readonly benchmarkModel?: Model<BenchmarkPresetDocument>,
  ) {}

  async onModuleInit() {
    await this.ensureSeeded();
  }

  async ensureSeeded() {
    const frameworkCount = await this.frameworkModel.countDocuments().exec();
    if (frameworkCount === 0) {
      await this.frameworkModel.insertMany(INITIAL_FRAMEWORKS);
    }
    const templateCount = await this.templateModel.countDocuments().exec();
    if (templateCount === 0) {
      await this.templateModel.insertMany(INITIAL_EXPERIMENT_TEMPLATES);
    }
    await this.ensureBenchmarksSeeded();
  }

  async ensureBenchmarksSeeded() {
    if (!this.benchmarkModel) return;
    const count = await this.benchmarkModel.countDocuments().exec();
    if (count === 0) {
      await this.benchmarkModel.insertMany(DEFAULT_BENCHMARK_PRESETS);
    }
  }

  async listFrameworks(onlyActive = false) {
    await this.ensureSeeded();
    const filter = onlyActive ? { isActive: true } : {};
    return this.frameworkModel.find(filter).sort({ name: 1 }).exec();
  }

  async listExperimentTemplates(onlyActive = false) {
    await this.ensureSeeded();
    const filter = onlyActive ? { isActive: true } : {};
    return this.templateModel.find(filter).sort({ name: 1 }).exec();
  }

  // Hybrid Framework Recommendation Engine (Section 4.3, FR-010, FR-011)
  async getProjectRecommendations(projectId: string, userId: string) {
    const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
    const existing = await this.recommendationModel
      .find({ projectId: project._id })
      .sort({ matchScore: -1 })
      .exec();

    if (existing.length > 0) {
      const frameworks = await this.listFrameworks(false);
      const fwMap = new Map(frameworks.map((f) => [f.slug, f]));
      return existing.map((rec) => ({
        ...rec.toObject(),
        frameworkDetails: fwMap.get(rec.frameworkSlug) || null,
      }));
    }

    return this.generateProjectRecommendations(projectId, userId);
  }

  async generateProjectRecommendations(projectId: string, userId: string) {
    await this.ensureSeeded();
    const { project, brief } = await this.projectsService.getProjectDetails(
      projectId,
      userId,
    );
    const hypotheses = await this.hypothesisModel
      .find({ projectId: project._id })
      .sort({ riskScore: -1 })
      .exec();
    const frameworks = await this.listFrameworks(true);

    // Deterministic scoring rules based on project stage, business category, missing brief elements, and highest-risk hypothesis dimensions
    const highRiskDimensions = new Set(
      hypotheses
        .filter((h) => h.riskScore >= 6 && h.status !== 'supported')
        .map((h) => h.dimension),
    );
    if (highRiskDimensions.size === 0) {
      highRiskDimensions.add('desirability');
      highRiskDimensions.add('viability');
    }

    const scored = frameworks.map((fw) => {
      let score = 60;
      const reasons: string[] = [];

      if (fw.applicableStages.includes(project.stage)) {
        score += 15;
        reasons.push(`Matches current development stage (${project.stage.replace(/_/g, ' ')})`);
      }

      if (fw.applicableCategories.includes(project.category)) {
        score += 10;
      }

      const matchingDimensions = fw.targetDimensions.filter((d) =>
        highRiskDimensions.has(d as any),
      );
      if (matchingDimensions.length > 0) {
        score += 20;
        reasons.push(
          `Directly addresses your highest-risk untested ${matchingDimensions.join(' & ')} assumptions`,
        );
      }

      if (
        fw.slug === 'customer-discovery-jtbd' &&
        (!brief.problemStatement || !brief.existingAlternatives)
      ) {
        score += 12;
        reasons.push('Recommended first because customer problem and existing workarounds need real-world discovery');
      }

      if (
        fw.slug === 'feasibility-concierge-prototype' &&
        ['physical_product', 'service', 'marketplace', 'retail'].includes(project.category)
      ) {
        score += 10;
        reasons.push(
          `Important for ${project.category.replace('_', ' ')} ideas where fulfillment and supplier constraints affect delivery`,
        );
      }

      const clampedScore = Math.min(98, score);
      const deterministicRationale =
        reasons.length > 0
          ? reasons.join('. ') + '.'
          : `Recommended for structured ${fw.targetDimensions.join('/')} validation.`;

      const topHypothesis = hypotheses.find((h) =>
        fw.targetDimensions.includes(h.dimension),
      );

      const aiAdaptedGuidance = topHypothesis
        ? `Apply ${fw.name} to test your high-risk assumption: "${topHypothesis.statement}". Focus on gathering verifiable observations from "${brief.targetAudience || 'your target customer segment'}" rather than general opinions.`
        : `Use ${fw.name} to systematically test the core ${fw.targetDimensions.join(' and ')} unknowns for "${project.title}" (${project.category.replace('_', ' ')}).`;

      return {
        framework: fw,
        matchScore: clampedScore,
        deterministicRationale,
        aiAdaptedGuidance,
        tailoredSteps: fw.actionableSteps,
      };
    });

    scored.sort((a, b) => b.matchScore - a.matchScore);

    await this.recommendationModel.deleteMany({ projectId: project._id }).exec();

    const created = await Promise.all(
      scored.map((item) =>
        this.recommendationModel.create({
          projectId: project._id,
          frameworkId: item.framework._id,
          frameworkSlug: item.framework.slug,
          frameworkName: item.framework.name,
          frameworkVersion: item.framework.version,
          matchScore: item.matchScore,
          deterministicRationale: item.deterministicRationale,
          aiAdaptedGuidance: item.aiAdaptedGuidance,
          tailoredSteps: item.tailoredSteps,
          status: 'recommended',
        }),
      ),
    );

    const fwMap = new Map(frameworks.map((f) => [f.slug, f]));
    return created.map((rec) => ({
      ...rec.toObject(),
      frameworkDetails: fwMap.get(rec.frameworkSlug) || null,
    }));
  }

  async updateRecommendationStatus(
    projectId: string,
    recommendationId: string,
    userId: string,
    status: 'recommended' | 'accepted' | 'rejected',
  ) {
    const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
    const rec = await this.recommendationModel
      .findOneAndUpdate(
        { _id: recommendationId, projectId: project._id },
        { $set: { status } },
        { new: true },
      )
      .exec();
    if (!rec) {
      throw new NotFoundException('Framework recommendation not found');
    }
    return rec;
  }

  // Internal Methodology Administration (Section 5 & NFR-012): Versioned updates
  async upsertFramework(dto: Partial<Framework> & { slug: string }) {
    if (!dto.slug || !dto.name) {
      throw new BadRequestException('Framework slug and name are required');
    }
    const existing = await this.frameworkModel.findOne({ slug: dto.slug }).exec();
    if (existing) {
      existing.name = dto.name ?? existing.name;
      existing.summary = dto.summary ?? existing.summary;
      existing.purpose = dto.purpose ?? existing.purpose;
      existing.whenToUse = dto.whenToUse ?? existing.whenToUse;
      if (Array.isArray(dto.targetDimensions))
        existing.targetDimensions = dto.targetDimensions;
      if (Array.isArray(dto.applicableStages))
        existing.applicableStages = dto.applicableStages;
      if (Array.isArray(dto.applicableCategories))
        existing.applicableCategories = dto.applicableCategories;
      if (Array.isArray(dto.actionableSteps))
        existing.actionableSteps = dto.actionableSteps;
      if (Array.isArray(dto.limitations)) existing.limitations = dto.limitations;
      if (Array.isArray(dto.references)) existing.references = dto.references;
      if (typeof dto.isActive === 'boolean') existing.isActive = dto.isActive;
      existing.version = (existing.version || 1) + 1; // Version bump preserves historical project trace
      await existing.save();
      return existing;
    }

    return this.frameworkModel.create({
      ...dto,
      version: 1,
    });
  }

  async upsertExperimentTemplate(dto: Partial<ExperimentTemplate> & { slug: string }) {
    if (!dto.slug || !dto.name) {
      throw new BadRequestException('Template slug and name are required');
    }
    const existing = await this.templateModel.findOne({ slug: dto.slug }).exec();
    if (existing) {
      existing.name = dto.name ?? existing.name;
      existing.description = dto.description ?? existing.description;
      existing.defaultObjectivePrompt =
        dto.defaultObjectivePrompt ?? existing.defaultObjectivePrompt;
      existing.participantGuidance =
        dto.participantGuidance ?? existing.participantGuidance;
      existing.defaultSuccessCriteriaTemplate =
        dto.defaultSuccessCriteriaTemplate ?? existing.defaultSuccessCriteriaTemplate;
      existing.requiredEvidenceGuidance =
        dto.requiredEvidenceGuidance ?? existing.requiredEvidenceGuidance;
      if (Array.isArray(dto.bestForDimensions))
        existing.bestForDimensions = dto.bestForDimensions;
      if (Array.isArray(dto.defaultExecutionSteps))
        existing.defaultExecutionSteps = dto.defaultExecutionSteps;
      if (Array.isArray(dto.sampleQuestionsOrTasks))
        existing.sampleQuestionsOrTasks = dto.sampleQuestionsOrTasks;
      if (Array.isArray(dto.suggestedMetrics))
        existing.suggestedMetrics = dto.suggestedMetrics;
      if (dto.typicalEffort) existing.typicalEffort = dto.typicalEffort;
      if (typeof dto.isActive === 'boolean') existing.isActive = dto.isActive;
      existing.version = (existing.version || 1) + 1;
      await existing.save();
      return existing;
    }

    return this.templateModel.create({
      ...dto,
      version: 1,
    });
  }

  private sanitizeBenchmarkItem(raw: any, index: number) {
    const name = String(raw?.name || raw?.title || '').trim().slice(0, 100);
    if (!name) {
      throw new BadRequestException(
        `Benchmark #${index + 1} requires a non-empty name`,
      );
    }
    const group: 'it' | 'non_it' =
      raw?.group === 'it' || raw?.group === 'software' ? 'it' : 'non_it';

    const rawDims = raw?.dims || raw || {};
    const rawVals = [
      rawDims.problem,
      rawDims.market,
      rawDims.readiness,
      rawDims.monetization,
      rawDims.founder ?? rawDims.founderFit,
    ].map((v) => Number(v) || 0);
    const asPercent = rawVals.some((v) => v > 25);

    const clampDim = (v: number, max: number) => {
      const scaled = asPercent ? (v / 100) * max : v;
      if (!Number.isFinite(scaled)) return 0;
      return Math.max(0, Math.min(max, Math.round(scaled)));
    };

    const dims: BenchmarkDimsMap = {
      problem: clampDim(rawVals[0], 25),
      market: clampDim(rawVals[1], 25),
      readiness: clampDim(rawVals[2], 15),
      monetization: clampDim(rawVals[3], 20),
      founder: clampDim(rawVals[4], 15),
    };
    const totalPercent =
      dims.problem + dims.market + dims.readiness + dims.monetization + dims.founder;

    const rawSlug = String(raw?.slug || raw?.id || name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48);
    const slug = rawSlug || `benchmark_${index + 1}`;

    return {
      slug,
      name,
      group,
      categoryTag: String(raw?.categoryTag || raw?.category || '').trim().slice(0, 60),
      notes: String(raw?.notes || raw?.evidence || '').trim().slice(0, 400),
      sources: Array.isArray(raw?.sources)
        ? raw.sources.map((s: any) => String(s || '').trim()).filter(Boolean).slice(0, 5)
        : [],
      dims,
      totalPercent,
      isDefault: Boolean(raw?.isDefault),
      sortOrder: typeof raw?.sortOrder === 'number' ? raw.sortOrder : index + 1,
      isActive: typeof raw?.isActive === 'boolean' ? raw.isActive : true,
    };
  }

  private formatBenchmarkDoc(doc: any) {
    return {
      id: doc.slug,
      slug: doc.slug,
      name: doc.name,
      group: doc.group as 'it' | 'non_it',
      categoryTag: doc.categoryTag || '',
      notes: doc.notes || '',
      sources: Array.isArray(doc.sources) ? doc.sources : [],
      dims: doc.dims,
      totalPercent: doc.totalPercent,
      isDefault: Boolean(doc.isDefault),
      sortOrder: doc.sortOrder ?? 0,
      isActive: doc.isActive !== false,
    };
  }

  async listBenchmarks(group?: 'it' | 'non_it') {
    await this.ensureBenchmarksSeeded();
    if (!this.benchmarkModel) {
      const list = group
        ? DEFAULT_BENCHMARK_PRESETS.filter((b) => b.group === group)
        : DEFAULT_BENCHMARK_PRESETS;
      return list.map((b) => this.formatBenchmarkDoc(b));
    }
    const filter: any = { isActive: true };
    if (group === 'it' || group === 'non_it') {
      filter.group = group;
    }
    const docs = await this.benchmarkModel
      .find(filter)
      .sort({ isDefault: -1, sortOrder: 1, name: 1 })
      .lean()
      .exec();
    return docs.map((d) => this.formatBenchmarkDoc(d));
  }

  async exportBenchmarks() {
    const benchmarks = await this.listBenchmarks();
    return {
      schemaVersion: '1.0',
      exportedAt: new Date().toISOString(),
      count: benchmarks.length,
      benchmarks: benchmarks.map(({ id: _id, ...rest }) => rest),
    };
  }

  async importBenchmarks(payload: {
    benchmarks: any[];
    mode?: 'merge' | 'replace';
  }) {
    if (!this.benchmarkModel) {
      throw new BadRequestException('Benchmark store unavailable');
    }
    if (!Array.isArray(payload?.benchmarks) || payload.benchmarks.length === 0) {
      throw new BadRequestException(
        'Provide a non-empty benchmarks array in your JSON.',
      );
    }

    const mode: 'merge' | 'replace' =
      payload.mode === 'replace' ? 'replace' : 'merge';

    const sanitized = payload.benchmarks.map((item, idx) =>
      this.sanitizeBenchmarkItem(item, idx),
    );

    // Ensure unique slugs in batch
    const seen = new Set<string>();
    const uniqueBatch = sanitized.map((item) => {
      let candidate = item.slug;
      let suffix = 2;
      while (seen.has(candidate)) {
        candidate = `${item.slug}_${suffix}`;
        suffix += 1;
      }
      seen.add(candidate);
      return { ...item, slug: candidate };
    });

    if (mode === 'replace') {
      await this.benchmarkModel.deleteMany({}).exec();
      await this.benchmarkModel.insertMany(uniqueBatch);
    } else {
      await this.ensureBenchmarksSeeded();
      for (const item of uniqueBatch) {
        if (item.isDefault) {
          await this.benchmarkModel
            .updateMany(
              { group: item.group, slug: { $ne: item.slug } },
              { $set: { isDefault: false } },
            )
            .exec();
        }
        await this.benchmarkModel
          .findOneAndUpdate(
            { slug: item.slug },
            { $set: item },
            { upsert: true, new: true, setDefaultsOnInsert: true },
          )
          .exec();
      }
    }

    // Ensure each present group has at least one default
    for (const grp of ['it', 'non_it'] as const) {
      const hasDefault = await this.benchmarkModel
        .exists({ group: grp, isActive: true, isDefault: true })
        .exec();
      if (!hasDefault) {
        const firstInGrp = await this.benchmarkModel
          .findOne({ group: grp, isActive: true })
          .sort({ sortOrder: 1, name: 1 })
          .exec();
        if (firstInGrp) {
          firstInGrp.isDefault = true;
          await firstInGrp.save();
        }
      }
    }

    const benchmarks = await this.listBenchmarks();
    return {
      mode,
      importedCount: uniqueBatch.length,
      totalCount: benchmarks.length,
      benchmarks,
    };
  }

  async setDefaultBenchmark(slug: string) {
    if (!this.benchmarkModel) {
      throw new BadRequestException('Benchmark store unavailable');
    }
    const target = await this.benchmarkModel.findOne({ slug }).exec();
    if (!target) {
      throw new NotFoundException(`Benchmark "${slug}" not found`);
    }
    await this.benchmarkModel
      .updateMany(
        { group: target.group, slug: { $ne: slug } },
        { $set: { isDefault: false } },
      )
      .exec();
    target.isDefault = true;
    await target.save();
    return this.formatBenchmarkDoc(target);
  }

  async deleteBenchmark(slug: string) {
    if (!this.benchmarkModel) {
      throw new BadRequestException('Benchmark store unavailable');
    }
    const target = await this.benchmarkModel.findOne({ slug }).exec();
    if (!target) {
      throw new NotFoundException(`Benchmark "${slug}" not found`);
    }
    const wasDefault = Boolean(target.isDefault);
    const grp = target.group;
    await this.benchmarkModel.deleteOne({ _id: target._id }).exec();

    if (wasDefault) {
      const next = await this.benchmarkModel
        .findOne({ group: grp, isActive: true })
        .sort({ sortOrder: 1, name: 1 })
        .exec();
      if (next) {
        next.isDefault = true;
        await next.save();
      }
    }
    return { deleted: slug };
  }

  async resetDefaultBenchmarks() {
    if (!this.benchmarkModel) {
      throw new BadRequestException('Benchmark store unavailable');
    }
    await this.benchmarkModel.deleteMany({}).exec();
    await this.benchmarkModel.insertMany(DEFAULT_BENCHMARK_PRESETS);
    const benchmarks = await this.listBenchmarks();
    return {
      resetCount: benchmarks.length,
      benchmarks,
    };
  }
}
