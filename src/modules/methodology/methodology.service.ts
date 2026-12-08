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
  BenchmarkVersion,
  BenchmarkVersionChangeType,
  BenchmarkVersionDocument,
  BenchmarkVersionScope,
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
  FormattedBenchmark,
  rankBenchmarksForIdea,
} from './benchmark-matcher';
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
    @Optional()
    @InjectModel(BenchmarkVersion.name)
    private readonly benchmarkVersionModel?: Model<BenchmarkVersionDocument>,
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

  private formatBenchmarkDoc(doc: any): FormattedBenchmark {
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

  private stripIdForSnapshot(list: FormattedBenchmark[]) {
    return list.map(({ id: _id, ...rest }) => rest);
  }

  private serializeBenchmarkForDiff(item: FormattedBenchmark) {
    return JSON.stringify({
      name: item.name,
      group: item.group,
      categoryTag: item.categoryTag || '',
      notes: item.notes || '',
      sources: item.sources || [],
      dims: item.dims,
      isDefault: Boolean(item.isDefault),
      isActive: item.isActive !== false,
    });
  }

  private computeBenchmarkDiff(
    prevList: FormattedBenchmark[],
    nextList: FormattedBenchmark[],
  ) {
    const prevMap = new Map(prevList.map((b) => [b.slug, b]));
    const nextMap = new Map(nextList.map((b) => [b.slug, b]));
    const added: string[] = [];
    const modified: string[] = [];
    const removed: string[] = [];

    for (const [slug, nextItem] of nextMap.entries()) {
      const prevItem = prevMap.get(slug);
      if (!prevItem) {
        added.push(nextItem.name);
      } else if (
        this.serializeBenchmarkForDiff(prevItem) !==
        this.serializeBenchmarkForDiff(nextItem)
      ) {
        modified.push(nextItem.name);
      }
    }
    for (const [slug, prevItem] of prevMap.entries()) {
      if (!nextMap.has(slug)) {
        removed.push(prevItem.name);
      }
    }
    return { added, modified, removed };
  }

  private async ensureInitialBenchmarkVersionSeeded(
    baselineList?: FormattedBenchmark[],
  ) {
    if (!this.benchmarkVersionModel) return;
    const count = await this.benchmarkVersionModel.countDocuments().exec();
    if (count > 0) return;

    const current = baselineList || (await this.listBenchmarks());
    const itCount = current.filter((b) => b.group === 'it').length;
    const nonItCount = current.filter((b) => b.group === 'non_it').length;

    await this.benchmarkVersionModel.create({
      versionNumber: 1,
      versionTag: 'v1',
      changeType: 'seed',
      scope: 'all',
      summary: `Initial benchmark baseline (${itCount} IT, ${nonItCount} Non-IT)`,
      diff: {
        added: current.map((b) => b.name),
        modified: [],
        removed: [],
      },
      itCount,
      nonItCount,
      totalCount: current.length,
      benchmarks: this.stripIdForSnapshot(current),
      createdByEmail: 'system',
      createdByName: 'System',
      isActive: true,
    });
  }

  private async recordBenchmarkVersion(params: {
    changeType: BenchmarkVersionChangeType;
    scope: BenchmarkVersionScope;
    summary: string;
    prevList: FormattedBenchmark[];
    nextList: FormattedBenchmark[];
    actor?: { email?: string; name?: string };
  }) {
    const itCount = params.nextList.filter((b) => b.group === 'it').length;
    const nonItCount = params.nextList.filter((b) => b.group === 'non_it').length;
    const diff = this.computeBenchmarkDiff(params.prevList, params.nextList);

    if (!this.benchmarkVersionModel) {
      return {
        versionNumber: 1,
        versionTag: 'v1',
        changeType: params.changeType,
        scope: params.scope,
        summary: params.summary,
        diff,
        itCount,
        nonItCount,
        totalCount: params.nextList.length,
        isActive: true,
      };
    }

    await this.ensureInitialBenchmarkVersionSeeded(params.prevList);

    const latest = await this.benchmarkVersionModel
      .findOne()
      .sort({ versionNumber: -1 })
      .select('versionNumber')
      .lean()
      .exec();

    const nextNum = (latest?.versionNumber || 0) + 1;
    const versionTag = `v${nextNum}`;

    await this.benchmarkVersionModel
      .updateMany({}, { $set: { isActive: false } })
      .exec();

    const created = await this.benchmarkVersionModel.create({
      versionNumber: nextNum,
      versionTag,
      changeType: params.changeType,
      scope: params.scope,
      summary: params.summary,
      diff,
      itCount,
      nonItCount,
      totalCount: params.nextList.length,
      benchmarks: this.stripIdForSnapshot(params.nextList),
      createdByEmail: params.actor?.email || 'admin',
      createdByName: params.actor?.name || 'Admin',
      isActive: true,
    });

    return {
      versionNumber: created.versionNumber,
      versionTag: created.versionTag,
      changeType: created.changeType,
      scope: created.scope,
      summary: created.summary,
      diff: created.diff,
      itCount: created.itCount,
      nonItCount: created.nonItCount,
      totalCount: created.totalCount,
      createdByEmail: created.createdByEmail,
      createdByName: created.createdByName,
      createdAt: (created as any).createdAt,
      isActive: true,
    };
  }

  async listBenchmarks(group?: 'it' | 'non_it'): Promise<FormattedBenchmark[]> {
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

  async exportBenchmarks(group?: 'it' | 'non_it') {
    const validGroup =
      group === 'it' || group === 'non_it' ? group : undefined;
    const benchmarks = await this.listBenchmarks(validGroup);
    return {
      schemaVersion: '1.1',
      scope: validGroup || 'all',
      exportedAt: new Date().toISOString(),
      count: benchmarks.length,
      benchmarks: this.stripIdForSnapshot(benchmarks),
    };
  }

  async importBenchmarks(
    payload: {
      benchmarks: any[];
      mode?: 'merge' | 'replace';
      targetGroup?: 'auto' | 'it' | 'non_it';
      summary?: string;
    },
    actor?: { email?: string; name?: string },
  ) {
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
    const targetGroup: 'auto' | 'it' | 'non_it' =
      payload.targetGroup === 'it' || payload.targetGroup === 'non_it'
        ? payload.targetGroup
        : 'auto';

    await this.ensureBenchmarksSeeded();
    const prevList = await this.listBenchmarks();

    const sanitized = payload.benchmarks.map((item, idx) => {
      const clean = this.sanitizeBenchmarkItem(item, idx);
      if (targetGroup === 'it' || targetGroup === 'non_it') {
        return { ...clean, group: targetGroup };
      }
      return clean;
    });

    // Avoid cross-group slug collisions when importing into a single group
    const otherGroupSlugs = new Set<string>();
    if (targetGroup === 'it' || targetGroup === 'non_it') {
      const otherDocs = await this.benchmarkModel
        .find({ group: { $ne: targetGroup } })
        .select('slug')
        .lean()
        .exec();
      for (const d of otherDocs) {
        if (d.slug) otherGroupSlugs.add(d.slug);
      }
    }

    // Ensure unique slugs within batch and against preserved group
    const seen = new Set<string>();
    const uniqueBatch = sanitized.map((item) => {
      let candidate = item.slug;
      if (otherGroupSlugs.has(candidate)) {
        candidate = `${candidate.slice(0, 40)}_${targetGroup}`;
      }
      let suffix = 2;
      while (seen.has(candidate) || otherGroupSlugs.has(candidate)) {
        candidate = `${item.slug.slice(0, 42)}_${suffix}`;
        suffix += 1;
      }
      seen.add(candidate);
      return { ...item, slug: candidate };
    });

    if (mode === 'replace') {
      if (targetGroup === 'it' || targetGroup === 'non_it') {
        await this.benchmarkModel.deleteMany({ group: targetGroup }).exec();
      } else {
        await this.benchmarkModel.deleteMany({}).exec();
      }
      await this.benchmarkModel.insertMany(uniqueBatch);
    } else {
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
    const itCount = benchmarks.filter((b) => b.group === 'it').length;
    const nonItCount = benchmarks.filter((b) => b.group === 'non_it').length;
    const scopeLabel =
      targetGroup === 'it'
        ? 'IT'
        : targetGroup === 'non_it'
          ? 'Non-IT'
          : 'mixed';
    const defaultSummary = `${mode === 'replace' ? 'Replaced' : 'Merged'} ${uniqueBatch.length} ${scopeLabel} benchmark(s)`;
    const version = await this.recordBenchmarkVersion({
      changeType: 'json_import',
      scope: targetGroup === 'auto' ? 'all' : targetGroup,
      summary: (payload.summary || '').trim() || defaultSummary,
      prevList,
      nextList: benchmarks,
      actor,
    });

    return {
      mode,
      targetGroup,
      importedCount: uniqueBatch.length,
      totalCount: benchmarks.length,
      itCount,
      nonItCount,
      version,
      benchmarks,
    };
  }

  async setDefaultBenchmark(
    slug: string,
    actor?: { email?: string; name?: string },
  ) {
    if (!this.benchmarkModel) {
      throw new BadRequestException('Benchmark store unavailable');
    }
    const prevList = await this.listBenchmarks();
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

    const nextList = await this.listBenchmarks();
    const version = await this.recordBenchmarkVersion({
      changeType: 'set_default',
      scope: target.group,
      summary: `Set "${target.name}" as default ${target.group === 'it' ? 'IT' : 'Non-IT'} benchmark`,
      prevList,
      nextList,
      actor,
    });

    return {
      ...this.formatBenchmarkDoc(target),
      version,
    };
  }

  async deleteBenchmark(
    slug: string,
    actor?: { email?: string; name?: string },
  ) {
    if (!this.benchmarkModel) {
      throw new BadRequestException('Benchmark store unavailable');
    }
    const prevList = await this.listBenchmarks();
    const target = await this.benchmarkModel.findOne({ slug }).exec();
    if (!target) {
      throw new NotFoundException(`Benchmark "${slug}" not found`);
    }
    const wasDefault = Boolean(target.isDefault);
    const grp = target.group;
    const deletedName = target.name;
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

    const nextList = await this.listBenchmarks();
    const version = await this.recordBenchmarkVersion({
      changeType: 'benchmark_delete',
      scope: grp,
      summary: `Deleted benchmark "${deletedName}"`,
      prevList,
      nextList,
      actor,
    });

    return { deleted: slug, version };
  }

  async resetDefaultBenchmarks(
    group: 'all' | 'it' | 'non_it' = 'all',
    actor?: { email?: string; name?: string },
  ) {
    if (!this.benchmarkModel) {
      throw new BadRequestException('Benchmark store unavailable');
    }
    const scope: BenchmarkVersionScope =
      group === 'it' || group === 'non_it' ? group : 'all';
    const prevList = await this.listBenchmarks();

    if (scope === 'it' || scope === 'non_it') {
      await this.benchmarkModel.deleteMany({ group: scope }).exec();
      await this.benchmarkModel.insertMany(
        DEFAULT_BENCHMARK_PRESETS.filter((b) => b.group === scope),
      );
    } else {
      await this.benchmarkModel.deleteMany({}).exec();
      await this.benchmarkModel.insertMany(DEFAULT_BENCHMARK_PRESETS);
    }

    const benchmarks = await this.listBenchmarks();
    const version = await this.recordBenchmarkVersion({
      changeType: 'reset_defaults',
      scope,
      summary:
        scope === 'all'
          ? 'Reset all benchmarks to built-in defaults (3 IT, 3 Non-IT)'
          : `Reset ${scope === 'it' ? 'IT' : 'Non-IT'} benchmarks to built-in defaults`,
      prevList,
      nextList: benchmarks,
      actor,
    });

    return {
      scope,
      resetCount: benchmarks.length,
      version,
      benchmarks,
    };
  }

  async listBenchmarkVersions() {
    await this.ensureBenchmarksSeeded();
    if (!this.benchmarkVersionModel) {
      return {
        activeVersion: {
          versionNumber: 1,
          versionTag: 'v1',
          summary: 'Initial benchmark baseline',
        },
        totalVersions: 1,
        versions: [],
      };
    }

    await this.ensureInitialBenchmarkVersionSeeded();

    const docs = await this.benchmarkVersionModel
      .find()
      .sort({ versionNumber: -1 })
      .select(
        'versionNumber versionTag changeType scope summary diff itCount nonItCount totalCount createdByEmail createdByName isActive createdAt',
      )
      .lean()
      .exec();

    const active = docs.find((d) => d.isActive) || docs[0] || null;
    return {
      activeVersion: active,
      totalVersions: docs.length,
      versions: docs,
    };
  }

  async getBenchmarkVersion(versionNumber: number) {
    if (!this.benchmarkVersionModel) {
      throw new BadRequestException('Benchmark version store unavailable');
    }
    const doc = await this.benchmarkVersionModel
      .findOne({ versionNumber })
      .lean()
      .exec();
    if (!doc) {
      throw new NotFoundException(
        `Benchmark version v${versionNumber} not found`,
      );
    }
    return doc;
  }

  async restoreBenchmarkVersion(
    versionNumber: number,
    actor?: { email?: string; name?: string },
  ) {
    if (!this.benchmarkModel || !this.benchmarkVersionModel) {
      throw new BadRequestException('Benchmark version store unavailable');
    }

    const target = await this.benchmarkVersionModel
      .findOne({ versionNumber })
      .lean()
      .exec();
    if (!target || !Array.isArray(target.benchmarks)) {
      throw new NotFoundException(
        `Benchmark version v${versionNumber} not found`,
      );
    }

    const prevList = await this.listBenchmarks();
    const restoredItems = target.benchmarks.map((item: any, idx: number) =>
      this.sanitizeBenchmarkItem(item, idx),
    );

    await this.benchmarkModel.deleteMany({}).exec();
    if (restoredItems.length > 0) {
      await this.benchmarkModel.insertMany(restoredItems);
    }

    // Ensure at least one default per present group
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
    const version = await this.recordBenchmarkVersion({
      changeType: 'version_restore',
      scope: 'all',
      summary: `Restored benchmark snapshot from ${target.versionTag}`,
      prevList,
      nextList: benchmarks,
      actor,
    });

    return {
      restoredFrom: versionNumber,
      version,
      benchmarks,
    };
  }

  async getMatchedBenchmarksForProject(projectId: string, userId: string) {
    const { project, brief } = await this.projectsService.getProjectDetails(
      projectId,
      userId,
    );
    const benchmarks = await this.listBenchmarks();
    return rankBenchmarksForIdea(
      {
        title: project.title,
        shortSummary: project.shortSummary,
        category: project.category,
        stage: project.stage,
        brief,
      },
      benchmarks,
    );
  }
}
