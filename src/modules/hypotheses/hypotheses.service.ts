import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  AuditEvent,
  AuditEventDocument,
  computeRiskScore,
  Evidence,
  EvidenceDocument,
  Hypothesis,
  HypothesisDimension,
  HypothesisDocument,
  HypothesisStatus,
  RiskLevel,
} from '../../schemas';
import { ProjectsService } from '../projects/projects.service';

export interface CreateHypothesisDto {
  statement: string;
  dimension: HypothesisDimension;
  impact?: RiskLevel;
  uncertainty?: RiskLevel;
  recommendedTestMethod?: string;
  successCriterion?: string;
  origin?: 'ai_suggested' | 'founder_created';
}

export interface UpdateHypothesisDto {
  statement?: string;
  dimension?: HypothesisDimension;
  impact?: RiskLevel;
  uncertainty?: RiskLevel;
  recommendedTestMethod?: string;
  successCriterion?: string;
  status?: HypothesisStatus;
}

@Injectable()
export class HypothesesService {
  constructor(
    @InjectModel(Hypothesis.name)
    private readonly hypothesisModel: Model<HypothesisDocument>,
    @InjectModel(Evidence.name)
    private readonly evidenceModel: Model<EvidenceDocument>,
    @InjectModel(AuditEvent.name)
    private readonly auditModel: Model<AuditEventDocument>,
    private readonly projectsService: ProjectsService,
  ) {}

  async listHypotheses(projectId: string, userId: string) {
    const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
    const hypotheses = await this.hypothesisModel
      .find({ projectId: project._id })
      .sort({ riskScore: -1, createdAt: 1 })
      .exec();

    const evidenceByHypothesis = await Promise.all(
      hypotheses.map(async (h) => {
        const evidence = await this.evidenceModel
          .find({ projectId: project._id, hypothesisIds: h._id })
          .exec();
        const verifiedCount = evidence.filter((e) => e.isVerifiedEvidence).length;
        const unverifiedCount = evidence.length - verifiedCount;
        return {
          ...h.toObject(),
          evidenceSummary: {
            total: evidence.length,
            verifiedCount,
            unverifiedCount,
            canMarkSupported: verifiedCount > 0,
          },
        };
      }),
    );

    return evidenceByHypothesis;
  }

  async createHypothesis(projectId: string, userId: string, dto: CreateHypothesisDto) {
    const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
    if (!dto.statement?.trim()) {
      throw new BadRequestException('Hypothesis statement is required');
    }
    const impact: RiskLevel = dto.impact || 'high';
    const uncertainty: RiskLevel = dto.uncertainty || 'high';
    const riskScore = computeRiskScore(impact, uncertainty);

    return this.hypothesisModel.create({
      projectId: project._id,
      statement: dto.statement.trim(),
      dimension: dto.dimension || 'desirability',
      impact,
      uncertainty,
      riskScore,
      recommendedTestMethod: dto.recommendedTestMethod || '',
      successCriterion: dto.successCriterion || '',
      status: 'untested',
      origin: dto.origin || 'founder_created',
    });
  }

  async createBatchHypotheses(
    projectId: string,
    userId: string,
    items: CreateHypothesisDto[],
  ) {
    const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException('At least one hypothesis is required');
    }

    const docs = items.map((dto) => {
      const impact: RiskLevel = dto.impact || 'high';
      const uncertainty: RiskLevel = dto.uncertainty || 'high';
      return {
        projectId: project._id,
        statement: dto.statement.trim(),
        dimension: dto.dimension || 'desirability',
        impact,
        uncertainty,
        riskScore: computeRiskScore(impact, uncertainty),
        recommendedTestMethod: dto.recommendedTestMethod || '',
        successCriterion: dto.successCriterion || '',
        status: 'untested' as HypothesisStatus,
        origin: dto.origin || 'ai_suggested',
      };
    });

    return this.hypothesisModel.insertMany(docs);
  }

  async updateHypothesis(
    projectId: string,
    hypothesisId: string,
    userId: string,
    dto: UpdateHypothesisDto,
  ) {
    const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
    const hypothesis = await this.hypothesisModel
      .findOne({ _id: hypothesisId, projectId: project._id })
      .exec();
    if (!hypothesis) {
      throw new NotFoundException('Hypothesis not found');
    }

    // Strict Enforcement of BR-01 & BR-02:
    // A hypothesis CANNOT be transitioned to 'supported' without verified real-world evidence.
    if (dto.status === 'supported' && hypothesis.status !== 'supported') {
      const verifiedEvidenceCount = await this.evidenceModel
        .countDocuments({
          projectId: project._id,
          hypothesisIds: hypothesis._id,
          isVerifiedEvidence: true,
        })
        .exec();

      if (verifiedEvidenceCount === 0) {
        throw new BadRequestException(
          'Business Rule Violation (BR-01 / BR-02): A hypothesis cannot be marked as Supported without at least one verified real-world evidence record (participant observation, quantitative measurement, or external research). AI statements and founder predictions do not count as verified evidence.',
        );
      }
    }

    const previousStatus = hypothesis.status;
    if (dto.statement) hypothesis.statement = dto.statement.trim();
    if (dto.dimension) hypothesis.dimension = dto.dimension;
    if (dto.impact) hypothesis.impact = dto.impact;
    if (dto.uncertainty) hypothesis.uncertainty = dto.uncertainty;
    hypothesis.riskScore = computeRiskScore(hypothesis.impact, hypothesis.uncertainty);

    if (typeof dto.recommendedTestMethod === 'string') {
      hypothesis.recommendedTestMethod = dto.recommendedTestMethod;
    }
    if (typeof dto.successCriterion === 'string') {
      hypothesis.successCriterion = dto.successCriterion;
    }
    if (dto.status) {
      hypothesis.status = dto.status;
    }

    await hypothesis.save();

    if (dto.status && dto.status !== previousStatus) {
      await this.auditModel.create({
        projectId: project._id,
        userId: new Types.ObjectId(userId),
        entityType: 'hypothesis',
        entityId: hypothesis._id.toString(),
        action: 'status_changed',
        previousValue: { status: previousStatus },
        newValue: { status: dto.status },
        reason: `Hypothesis status changed from ${previousStatus} to ${dto.status}`,
      });
    }

    return hypothesis;
  }

  async deleteHypothesis(projectId: string, hypothesisId: string, userId: string) {
    const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
    const deleted = await this.hypothesisModel
      .findOneAndDelete({ _id: hypothesisId, projectId: project._id })
      .exec();
    if (!deleted) {
      throw new NotFoundException('Hypothesis not found');
    }
    return { deleted: true, hypothesisId };
  }
}
