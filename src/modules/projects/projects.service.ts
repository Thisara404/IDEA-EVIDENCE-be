import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  AIInteraction,
  AIInteractionDocument,
  AuditEvent,
  AuditEventDocument,
  BusinessCategory,
  ClarificationQaItem,
  CustomBenchmarkRecord,
  DevelopmentStage,
  Evidence,
  EvidenceDocument,
  Experiment,
  ExperimentDocument,
  ExperimentResult,
  ExperimentResultDocument,
  FrameworkRecommendation,
  FrameworkRecommendationDocument,
  Hypothesis,
  HypothesisDocument,
  IdeaBrief,
  IdeaBriefDocument,
  IdeaProject,
  IdeaProjectDocument,
  ValidationDecision,
  ValidationDecisionDocument,
} from '../../schemas';
import {
  computeProjectScorecard,
  createDefaultScorecardMap,
  SCORECARD_DEFINITIONS,
} from './scorecard-defaults';

export interface CreateProjectDto {
  title: string;
  rawDescription: string;
  category?: BusinessCategory;
  stage?: DevelopmentStage;
  problemStatement?: string;
  targetAudience?: string;
  targetMarket?: string;
  valueProposition?: string;
  existingAlternatives?: string;
  revenueHypothesis?: string;
  keyConstraints?: string;
}

export interface UpdateProjectDto {
  title?: string;
  shortSummary?: string;
  category?: BusinessCategory;
  stage?: DevelopmentStage;
  status?: 'active' | 'archived';
  currentStep?: number;
  customBenchmarks?: CustomBenchmarkRecord[];
}

export interface UpdateScorecardParamDto {
  dimensionKey: string;
  paramId: string;
  score: number;
  verified?: boolean;
}

export interface UpdateBriefDto {
  rawDescription?: string;
  problemStatement?: string;
  targetAudience?: string;
  targetMarket?: string;
  valueProposition?: string;
  existingAlternatives?: string;
  revenueHypothesis?: string;
  keyConstraints?: string;
  clarificationQa?: ClarificationQaItem[];
}

@Injectable()
export class ProjectsService {
  constructor(
    @InjectModel(IdeaProject.name)
    private readonly projectModel: Model<IdeaProjectDocument>,
    @InjectModel(IdeaBrief.name)
    private readonly briefModel: Model<IdeaBriefDocument>,
    @InjectModel(Hypothesis.name)
    private readonly hypothesisModel: Model<HypothesisDocument>,
    @InjectModel(FrameworkRecommendation.name)
    private readonly recommendationModel: Model<FrameworkRecommendationDocument>,
    @InjectModel(Experiment.name)
    private readonly experimentModel: Model<ExperimentDocument>,
    @InjectModel(ExperimentResult.name)
    private readonly resultModel: Model<ExperimentResultDocument>,
    @InjectModel(Evidence.name)
    private readonly evidenceModel: Model<EvidenceDocument>,
    @InjectModel(ValidationDecision.name)
    private readonly decisionModel: Model<ValidationDecisionDocument>,
    @InjectModel(AIInteraction.name)
    private readonly aiInteractionModel: Model<AIInteractionDocument>,
    @InjectModel(AuditEvent.name)
    private readonly auditModel: Model<AuditEventDocument>,
  ) {}

  async verifyProjectOwnership(projectId: string, userId: string): Promise<IdeaProjectDocument> {
    if (!Types.ObjectId.isValid(projectId)) {
      throw new NotFoundException('Project not found');
    }
    const project = await this.projectModel.findById(projectId).exec();
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    if (project.ownerId.toString() !== userId) {
      // NFR-001 & NFR-002: Enforce strict project isolation
      throw new ForbiddenException('Access denied to this validation project');
    }
    return project;
  }

  async listProjects(userId: string, includeArchived = true) {
    const filter: any = { ownerId: new Types.ObjectId(userId) };
    if (!includeArchived) {
      filter.status = 'active';
    }
    const projects = await this.projectModel.find(filter).sort({ updatedAt: -1 }).exec();

    const enriched = await Promise.all(
      projects.map(async (project) => {
        const [hypotheses, experiments, evidence, decisions] = await Promise.all([
          this.hypothesisModel.find({ projectId: project._id }).exec(),
          this.experimentModel.find({ projectId: project._id }).exec(),
          this.evidenceModel.find({ projectId: project._id }).exec(),
          this.decisionModel.find({ projectId: project._id }).sort({ decidedAt: -1 }).limit(1).exec(),
        ]);

        const supportedCount = hypotheses.filter((h) => h.status === 'supported').length;
        const criticalUntested = hypotheses.filter(
          (h) => h.riskScore >= 6 && (h.status === 'untested' || h.status === 'testing'),
        ).length;
        const verifiedEvidenceCount = evidence.filter((e) => e.isVerifiedEvidence).length;
        const completedExperiments = experiments.filter((e) => e.status === 'completed').length;

        const computed = computeProjectScorecard(project.scorecard);
        const scorePercent = computed.totalPercent;

        return {
          ...project.toObject(),
          metrics: {
            totalHypotheses: hypotheses.length,
            supportedHypotheses: supportedCount,
            criticalUnresolvedRisks: criticalUntested,
            totalExperiments: experiments.length,
            completedExperiments,
            totalEvidence: evidence.length,
            verifiedEvidence: verifiedEvidenceCount,
            latestDecision: decisions[0]?.outcome || null,
            scorePercent,
          },
        };
      }),
    );

    return enriched;
  }

  async createProject(userId: string, dto: CreateProjectDto) {
    if (!dto.title?.trim() || !dto.rawDescription?.trim()) {
      throw new BadRequestException('Project title and idea description are required');
    }

    const shortSummary =
      dto.rawDescription.trim().length > 180
        ? dto.rawDescription.trim().slice(0, 177) + '...'
        : dto.rawDescription.trim();

    const project = await this.projectModel.create({
      ownerId: new Types.ObjectId(userId),
      title: dto.title.trim(),
      shortSummary,
      category: dto.category || 'software',
      stage: dto.stage || 'idea',
      status: 'active',
      currentStep: 1,
      scorecard: createDefaultScorecardMap(),
    });

    const brief = await this.briefModel.create({
      projectId: project._id,
      rawDescription: dto.rawDescription.trim(),
      problemStatement: dto.problemStatement || '',
      targetAudience: dto.targetAudience || '',
      targetMarket: dto.targetMarket || '',
      valueProposition: dto.valueProposition || '',
      existingAlternatives: dto.existingAlternatives || '',
      revenueHypothesis: dto.revenueHypothesis || '',
      keyConstraints: dto.keyConstraints || '',
      clarificationQa: [],
      version: 1,
    });

    return { project, brief };
  }

  async getProjectDetails(projectId: string, userId: string) {
    const project = await this.verifyProjectOwnership(projectId, userId);
    let brief = await this.briefModel.findOne({ projectId: project._id }).exec();
    if (!brief) {
      brief = await this.briefModel.create({
        projectId: project._id,
        rawDescription: project.shortSummary,
      });
    }
    return { project, brief };
  }

  async updateProject(projectId: string, userId: string, dto: UpdateProjectDto) {
    const project = await this.verifyProjectOwnership(projectId, userId);
    if (dto.title) project.title = dto.title.trim();
    if (dto.shortSummary) project.shortSummary = dto.shortSummary.trim();
    if (dto.category) project.category = dto.category;
    if (dto.stage) project.stage = dto.stage;
    if (dto.status) project.status = dto.status;
    if (typeof dto.currentStep === 'number') project.currentStep = dto.currentStep;

    if (Array.isArray(dto.customBenchmarks)) {
      const clamp = (val: unknown, max: number) => {
        const n = Number(val);
        if (!Number.isFinite(n)) return 0;
        return Math.max(0, Math.min(max, Math.round(n)));
      };
      project.customBenchmarks = dto.customBenchmarks
        .slice(0, 25)
        .filter((item) => item && typeof item.name === 'string' && item.name.trim())
        .map((item, idx) => {
          const problem = clamp(item.dims?.problem, 25);
          const market = clamp(item.dims?.market, 25);
          const readiness = clamp(item.dims?.readiness, 15);
          const monetization = clamp(item.dims?.monetization, 20);
          const founder = clamp(item.dims?.founder, 15);
          const dims = { problem, market, readiness, monetization, founder };
          const totalPercent = problem + market + readiness + monetization + founder;
          return {
            id: String(item.id || `custom_${idx + 1}`).trim().slice(0, 80),
            name: item.name.trim().slice(0, 80),
            group: item.group === 'it' || item.group === 'non_it' ? item.group : 'custom',
            categoryTag: item.categoryTag ? String(item.categoryTag).trim().slice(0, 60) : undefined,
            notes: item.notes ? String(item.notes).trim().slice(0, 500) : undefined,
            totalPercent,
            dims,
          };
        });
    }

    await project.save();
    return project;
  }

  async updateScorecardParam(
    projectId: string,
    userId: string,
    dto: UpdateScorecardParamDto,
  ) {
    const project = await this.verifyProjectOwnership(projectId, userId);
    const dim = SCORECARD_DEFINITIONS.find((d) => d.key === dto.dimensionKey);
    if (!dim) {
      throw new BadRequestException('Invalid scorecard dimension key');
    }
    const param = dim.params.find((p) => p.id === dto.paramId);
    if (!param) {
      throw new BadRequestException('Invalid scorecard parameter id');
    }

    const defaults = createDefaultScorecardMap();
    const rawMap = project.scorecard || {};
    const nextMap: Record<string, Record<string, { score: number; verified: boolean }>> = {};
    for (const d of SCORECARD_DEFINITIONS) {
      nextMap[d.key] = {
        ...(defaults[d.key] || {}),
        ...(rawMap[d.key] || {}),
      };
    }

    const existingDim = { ...(nextMap[dim.key] || {}) };
    const prevEntry = existingDim[param.id] || {
      score: param.score,
      verified: param.verified,
    };

    const clampedScore = Math.max(0, Math.min(param.max, Math.round(dto.score)));
    existingDim[param.id] = {
      score: clampedScore,
      verified:
        typeof dto.verified === 'boolean' ? dto.verified : prevEntry.verified,
    };
    nextMap[dim.key] = existingDim;
    project.scorecard = nextMap;
    project.markModified('scorecard');
    await project.save();

    return {
      scorecard: computeProjectScorecard(project.scorecard),
      updatedParam: {
        dimensionKey: dim.key,
        paramId: param.id,
        ...existingDim[param.id],
      },
    };
  }

  async updateBrief(projectId: string, userId: string, dto: UpdateBriefDto) {
    const project = await this.verifyProjectOwnership(projectId, userId);
    const brief = await this.briefModel.findOne({ projectId: project._id }).exec();
    if (!brief) {
      throw new NotFoundException('Idea brief not found');
    }

    // Both Beginner and Advanced mode save to the same underlying IdeaBrief record (FR-002, BR-06)
    if (typeof dto.rawDescription === 'string') {
      brief.rawDescription = dto.rawDescription;
      project.shortSummary =
        dto.rawDescription.trim().length > 180
          ? dto.rawDescription.trim().slice(0, 177) + '...'
          : dto.rawDescription.trim();
      await project.save();
    }
    if (typeof dto.problemStatement === 'string') brief.problemStatement = dto.problemStatement;
    if (typeof dto.targetAudience === 'string') brief.targetAudience = dto.targetAudience;
    if (typeof dto.targetMarket === 'string') brief.targetMarket = dto.targetMarket;
    if (typeof dto.valueProposition === 'string') brief.valueProposition = dto.valueProposition;
    if (typeof dto.existingAlternatives === 'string')
      brief.existingAlternatives = dto.existingAlternatives;
    if (typeof dto.revenueHypothesis === 'string') brief.revenueHypothesis = dto.revenueHypothesis;
    if (typeof dto.keyConstraints === 'string') brief.keyConstraints = dto.keyConstraints;
    if (Array.isArray(dto.clarificationQa)) {
      brief.clarificationQa = dto.clarificationQa.map((item) => ({
        question: item.question,
        answer: item.answer || '',
        rationale: item.rationale || '',
        askedAt: item.askedAt ? new Date(item.askedAt) : new Date(),
      }));
    }

    brief.version = (brief.version || 1) + 1;
    await brief.save();
    return brief;
  }

  async deleteProject(projectId: string, userId: string) {
    const project = await this.verifyProjectOwnership(projectId, userId);
    const pid = project._id;

    // US-12 & NFR-016: Cascading delete across all linked collections for data integrity and privacy
    await Promise.all([
      this.briefModel.deleteMany({ projectId: pid }).exec(),
      this.hypothesisModel.deleteMany({ projectId: pid }).exec(),
      this.recommendationModel.deleteMany({ projectId: pid }).exec(),
      this.experimentModel.deleteMany({ projectId: pid }).exec(),
      this.resultModel.deleteMany({ projectId: pid }).exec(),
      this.evidenceModel.deleteMany({ projectId: pid }).exec(),
      this.decisionModel.deleteMany({ projectId: pid }).exec(),
      this.aiInteractionModel.deleteMany({ projectId: pid }).exec(),
      this.auditModel.deleteMany({ projectId: pid }).exec(),
      this.projectModel.findByIdAndDelete(pid).exec(),
    ]);

    return { deleted: true, projectId };
  }
}
