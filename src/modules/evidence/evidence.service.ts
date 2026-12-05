import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  Evidence,
  EvidenceDocument,
  EvidenceOriginType,
  Hypothesis,
  HypothesisDocument,
  HypothesisStatus,
  IdeaProject,
  IdeaProjectDocument,
  isOriginVerified,
} from '../../schemas';
import { ProjectsService } from '../projects/projects.service';
import { createDefaultScorecardMap } from '../projects/scorecard-defaults';

export interface CreateEvidenceDto {
  experimentId?: string;
  hypothesisIds: string[];
  originType: EvidenceOriginType;
  direction: 'supports' | 'contradicts' | 'neutral';
  title: string;
  findings: string;
  directQuotesOrMetrics?: string;
  sourceReference?: string;
  participantCount?: number;
  limitations?: string;
  observedAt?: string;
}

export interface HypothesisEvaluationSummary {
  hypothesisId: string;
  suggestedStatus: HypothesisStatus;
  verifiedSupportingCount: number;
  verifiedContradictingCount: number;
  unverifiedCount: number;
  hasMissingEvidence: boolean;
  hasContradictingEvidence: boolean;
  hasConflictingEvidence: boolean;
  evaluationExplanation: string;
}

@Injectable()
export class EvidenceService {
  constructor(
    @InjectModel(Evidence.name)
    private readonly evidenceModel: Model<EvidenceDocument>,
    @InjectModel(Hypothesis.name)
    private readonly hypothesisModel: Model<HypothesisDocument>,
    private readonly projectsService: ProjectsService,
    @Optional()
    @InjectModel(IdeaProject.name)
    private readonly projectModel?: Model<IdeaProjectDocument>,
  ) {}

  async listEvidence(
    projectId: string,
    userId: string,
    filters?: { hypothesisId?: string; experimentId?: string },
  ) {
    const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
    const query: any = { projectId: project._id };
    if (filters?.hypothesisId && Types.ObjectId.isValid(filters.hypothesisId)) {
      query.hypothesisIds = new Types.ObjectId(filters.hypothesisId);
    }
    if (filters?.experimentId && Types.ObjectId.isValid(filters.experimentId)) {
      query.experimentId = new Types.ObjectId(filters.experimentId);
    }

    return this.evidenceModel.find(query).sort({ observedAt: -1, createdAt: -1 }).exec();
  }

  async createEvidence(projectId: string, userId: string, dto: CreateEvidenceDto) {
    const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
    if (!dto.title?.trim() || !dto.findings?.trim()) {
      throw new BadRequestException('Evidence title and findings are required');
    }
    if (!Array.isArray(dto.hypothesisIds) || dto.hypothesisIds.length === 0) {
      throw new BadRequestException(
        'Evidence must be linked to at least one hypothesis (FR-017)',
      );
    }
    const hypothesisObjectIds = await this.resolveProjectHypothesisIds(
      project._id,
      dto.hypothesisIds,
    );

    // Strict enforcement of BR-02:
    // AI-generated statements and founder predictions cannot become verified evidence records.
    const isVerifiedEvidence = isOriginVerified(dto.originType);

    const evidence = await this.evidenceModel.create({
      projectId: project._id,
      experimentId:
        dto.experimentId && Types.ObjectId.isValid(dto.experimentId)
          ? new Types.ObjectId(dto.experimentId)
          : undefined,
      hypothesisIds: hypothesisObjectIds,
      originType: dto.originType,
      isVerifiedEvidence,
      direction: dto.direction || 'neutral',
      title: dto.title.trim(),
      findings: dto.findings.trim(),
      directQuotesOrMetrics: dto.directQuotesOrMetrics || '',
      sourceReference: dto.sourceReference || '',
      participantCount:
        typeof dto.participantCount === 'number'
          ? Math.max(0, dto.participantCount)
          : isVerifiedEvidence
            ? 1
            : 0,
      limitations: dto.limitations || '',
      observedAt: dto.observedAt ? new Date(dto.observedAt) : new Date(),
    });

    const evaluations = await Promise.all(
      hypothesisObjectIds.map((hId) =>
        this.evaluateHypothesisEvidence(project._id.toString(), hId.toString()),
      ),
    );

    if (isVerifiedEvidence && this.projectModel) {
      const targetParam =
        dto.originType === 'quantitative_measurement' ? 'waitlist' : 'other_sig';
      const nextMap = { ...(project.scorecard || createDefaultScorecardMap()) };
      const readiness = { ...(nextMap.readiness || {}) };
      const current = readiness[targetParam] || {
        score: targetParam === 'waitlist' ? 1 : 3,
        verified: false,
      };
      readiness[targetParam] = {
        score: Math.min(5, (current.score || 0) + 1),
        verified: true,
      };
      nextMap.readiness = readiness;
      await this.projectModel
        .updateOne({ _id: project._id }, { $set: { scorecard: nextMap } })
        .exec();
    }

    return {
      evidence,
      hypothesisEvaluations: evaluations,
    };
  }

  /**
   * Validates client- or agent-supplied hypothesis ids: every id must be a valid ObjectId
   * of a hypothesis inside this project (NFR-001). Returns de-duplicated ObjectIds.
   */
  private async resolveProjectHypothesisIds(
    projectObjectId: Types.ObjectId,
    rawIds: string[],
  ): Promise<Types.ObjectId[]> {
    const uniqueIds = Array.from(new Set(rawIds.map((id) => String(id))));
    const invalid = uniqueIds.filter((id) => !Types.ObjectId.isValid(id));
    if (invalid.length > 0) {
      throw new BadRequestException(`Invalid hypothesis id(s): ${invalid.join(', ')}`);
    }
    const objectIds = uniqueIds.map((id) => new Types.ObjectId(id));
    const found = await this.hypothesisModel
      .find({ _id: { $in: objectIds }, projectId: projectObjectId })
      .select('_id')
      .exec();
    if (found.length !== objectIds.length) {
      throw new BadRequestException(
        'One or more linked hypotheses do not exist in this workspace',
      );
    }
    return objectIds;
  }

  /** Ownership-checked evaluation used by the REST endpoint and the coach agent. */
  async evaluateHypothesisForUser(
    projectId: string,
    hypothesisId: string,
    userId: string,
  ): Promise<HypothesisEvaluationSummary> {
    const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
    if (!Types.ObjectId.isValid(hypothesisId)) {
      throw new NotFoundException('Hypothesis not found');
    }
    const hypothesis = await this.hypothesisModel
      .findOne({ _id: new Types.ObjectId(hypothesisId), projectId: project._id })
      .select('_id')
      .exec();
    if (!hypothesis) {
      throw new NotFoundException('Hypothesis not found');
    }
    return this.evaluateHypothesisEvidence(project._id.toString(), hypothesisId);
  }

  // FR-018, FR-022, BR-02, BR-04, BR-08:
  // Transparent evaluation rules distinguishing missing evidence from contradicting or conflicting evidence
  async evaluateHypothesisEvidence(
    projectId: string,
    hypothesisId: string,
  ): Promise<HypothesisEvaluationSummary> {
    const pObjId = new Types.ObjectId(projectId);
    const hObjId = new Types.ObjectId(hypothesisId);

    const allEvidence = await this.evidenceModel
      .find({ projectId: pObjId, hypothesisIds: hObjId })
      .exec();

    const verified = allEvidence.filter((e) => e.isVerifiedEvidence);
    const unverifiedCount = allEvidence.length - verified.length;
    const verifiedSupportingCount = verified.filter(
      (e) => e.direction === 'supports',
    ).length;
    const verifiedContradictingCount = verified.filter(
      (e) => e.direction === 'contradicts',
    ).length;

    // FR-018: Distinguish missing evidence from contradicting evidence
    if (verified.length === 0) {
      return {
        hypothesisId,
        suggestedStatus: unverifiedCount > 0 ? 'inconclusive' : 'untested',
        verifiedSupportingCount: 0,
        verifiedContradictingCount: 0,
        unverifiedCount,
        hasMissingEvidence: true,
        hasContradictingEvidence: false,
        hasConflictingEvidence: false,
        evaluationExplanation:
          unverifiedCount > 0
            ? `Missing verified real-world evidence. ${unverifiedCount} prediction/AI statement record(s) exist, which cannot validate a hypothesis (BR-02).`
            : 'Missing evidence: No real-world observations or measurements recorded yet.',
      };
    }

    // BR-04: The same hypothesis can be tested using multiple experiments, including contradictory results
    if (verifiedSupportingCount > 0 && verifiedContradictingCount > 0) {
      return {
        hypothesisId,
        suggestedStatus: 'inconclusive',
        verifiedSupportingCount,
        verifiedContradictingCount,
        unverifiedCount,
        hasMissingEvidence: false,
        hasContradictingEvidence: true,
        hasConflictingEvidence: true,
        evaluationExplanation: `Conflicting verified evidence (BR-04): ${verifiedSupportingCount} supporting and ${verifiedContradictingCount} contradicting record(s). Investigate customer segment differences before concluding.`,
      };
    }

    if (verifiedContradictingCount > 0 && verifiedSupportingCount === 0) {
      return {
        hypothesisId,
        suggestedStatus: 'contradicted',
        verifiedSupportingCount: 0,
        verifiedContradictingCount,
        unverifiedCount,
        hasMissingEvidence: false,
        hasContradictingEvidence: true,
        hasConflictingEvidence: false,
        evaluationExplanation: `Contradicted by ${verifiedContradictingCount} verified real-world evidence record(s) (FR-018).`,
      };
    }

    if (verifiedSupportingCount > 0) {
      return {
        hypothesisId,
        suggestedStatus: 'supported',
        verifiedSupportingCount,
        verifiedContradictingCount: 0,
        unverifiedCount,
        hasMissingEvidence: false,
        hasContradictingEvidence: false,
        hasConflictingEvidence: false,
        evaluationExplanation: `Supported by ${verifiedSupportingCount} verified real-world evidence record(s) with zero contradicting evidence.`,
      };
    }

    return {
      hypothesisId,
      suggestedStatus: 'inconclusive',
      verifiedSupportingCount: 0,
      verifiedContradictingCount: 0,
      unverifiedCount,
      hasMissingEvidence: false,
      hasContradictingEvidence: false,
      hasConflictingEvidence: false,
      evaluationExplanation:
        'Recorded evidence is neutral and does not decisively support or contradict the hypothesis (BR-08).',
    };
  }

  async deleteEvidence(projectId: string, evidenceId: string, userId: string) {
    const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
    const deleted = await this.evidenceModel
      .findOneAndDelete({ _id: evidenceId, projectId: project._id })
      .exec();
    if (!deleted) {
      throw new NotFoundException('Evidence record not found');
    }
    return { deleted: true, evidenceId };
  }
}
