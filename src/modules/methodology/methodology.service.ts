import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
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
}
