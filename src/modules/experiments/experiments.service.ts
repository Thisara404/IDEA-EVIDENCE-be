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
  Evidence,
  EvidenceDocument,
  Experiment,
  ExperimentDocument,
  ExperimentResult,
  ExperimentResultDocument,
  ExperimentStatus,
  ExperimentTemplate,
  ExperimentTemplateDocument,
  Hypothesis,
  HypothesisDocument,
} from '../../schemas';
import { ProjectsService } from '../projects/projects.service';

export interface CreateExperimentDto {
  hypothesisIds: string[];
  templateSlug: string;
  title?: string;
  objective?: string;
  targetParticipants?: string;
  executionSteps?: string[];
  interviewOrTaskPrompts?: string[];
  metrics?: string[];
  successCriteria?: string;
  requiredEvidence?: string;
  effortLevel?: 'low' | 'medium' | 'high';
  status?: ExperimentStatus;
}

export interface UpdateExperimentDto {
  hypothesisIds?: string[];
  title?: string;
  objective?: string;
  targetParticipants?: string;
  executionSteps?: string[];
  interviewOrTaskPrompts?: string[];
  metrics?: string[];
  successCriteria?: string;
  requiredEvidence?: string;
  effortLevel?: 'low' | 'medium' | 'high';
  status?: ExperimentStatus;
  criteriaChangeReason?: string;
}

@Injectable()
export class ExperimentsService {
  constructor(
    @InjectModel(Experiment.name)
    private readonly experimentModel: Model<ExperimentDocument>,
    @InjectModel(ExperimentTemplate.name)
    private readonly templateModel: Model<ExperimentTemplateDocument>,
    @InjectModel(Hypothesis.name)
    private readonly hypothesisModel: Model<HypothesisDocument>,
    @InjectModel(Evidence.name)
    private readonly evidenceModel: Model<EvidenceDocument>,
    @InjectModel(ExperimentResult.name)
    private readonly resultModel: Model<ExperimentResultDocument>,
    @InjectModel(AuditEvent.name)
    private readonly auditModel: Model<AuditEventDocument>,
    private readonly projectsService: ProjectsService,
  ) {}

  async listExperiments(projectId: string, userId: string) {
    const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
    const experiments = await this.experimentModel
      .find({ projectId: project._id })
      .sort({ createdAt: -1 })
      .exec();

    const enriched = await Promise.all(
      experiments.map(async (exp) => {
        const [evidence, result, linkedHypotheses] = await Promise.all([
          this.evidenceModel
            .find({ projectId: project._id, experimentId: exp._id })
            .exec(),
          this.resultModel
            .findOne({ projectId: project._id, experimentId: exp._id })
            .exec(),
          this.hypothesisModel
            .find({ _id: { $in: exp.hypothesisIds }, projectId: project._id })
            .exec(),
        ]);

        return {
          ...exp.toObject(),
          linkedHypotheses: linkedHypotheses.map((h) => ({
            _id: h._id,
            statement: h.statement,
            dimension: h.dimension,
            status: h.status,
          })),
          evidenceCount: evidence.length,
          verifiedEvidenceCount: evidence.filter((e) => e.isVerifiedEvidence).length,
          latestResult: result || null,
        };
      }),
    );

    return enriched;
  }

  async createExperiment(
    projectId: string,
    userId: string,
    dto: CreateExperimentDto,
  ) {
    const { project } = await this.projectsService.getProjectDetails(projectId, userId);
    if (!Array.isArray(dto.hypothesisIds) || dto.hypothesisIds.length === 0) {
      throw new BadRequestException(
        'An experiment must be linked to at least one hypothesis (FR-013)',
      );
    }

    const template = await this.templateModel
      .findOne({ slug: dto.templateSlug })
      .exec();
    if (!template) {
      throw new NotFoundException(`Experiment template "${dto.templateSlug}" not found`);
    }

    const validHypotheses = await this.findProjectHypotheses(
      project._id,
      dto.hypothesisIds,
    );

    const primaryHypothesis = validHypotheses[0];
    const experiment = await this.experimentModel.create({
      projectId: project._id,
      hypothesisIds: validHypotheses.map((h) => h._id),
      templateSlug: template.slug,
      templateVersion: template.version,
      title:
        dto.title?.trim() ||
        `${template.name}: ${primaryHypothesis.statement.slice(0, 60)}`,
      objective:
        dto.objective?.trim() ||
        `${template.defaultObjectivePrompt} Testing: "${primaryHypothesis.statement}"`,
      targetParticipants:
        dto.targetParticipants?.trim() || template.participantGuidance,
      executionSteps:
        Array.isArray(dto.executionSteps) && dto.executionSteps.length > 0
          ? dto.executionSteps
          : template.defaultExecutionSteps.map((s) =>
              s.replace('{{idea}}', project.title),
            ),
      interviewOrTaskPrompts:
        Array.isArray(dto.interviewOrTaskPrompts) &&
        dto.interviewOrTaskPrompts.length > 0
          ? dto.interviewOrTaskPrompts
          : template.sampleQuestionsOrTasks,
      metrics:
        Array.isArray(dto.metrics) && dto.metrics.length > 0
          ? dto.metrics
          : template.suggestedMetrics,
      successCriteria:
        dto.successCriteria?.trim() ||
        primaryHypothesis.successCriterion ||
        template.defaultSuccessCriteriaTemplate,
      requiredEvidence:
        dto.requiredEvidence?.trim() || template.requiredEvidenceGuidance,
      effortLevel: dto.effortLevel || template.typicalEffort,
      status: dto.status || 'ready',
      startedAt: dto.status === 'in_progress' ? new Date() : undefined,
    });

    // US-07 Business Rule:
    // Creating an experiment transitions untested linked hypotheses to 'testing' — NEVER 'supported'.
    await this.hypothesisModel
      .updateMany(
        {
          _id: { $in: validHypotheses.map((h) => h._id) },
          projectId: project._id,
          status: 'untested',
        },
        { $set: { status: 'testing' } },
      )
      .exec();

    return experiment;
  }

  async updateExperiment(
    projectId: string,
    experimentId: string,
    userId: string,
    dto: UpdateExperimentDto,
  ) {
    const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
    const experiment = await this.experimentModel
      .findOne({ _id: experimentId, projectId: project._id })
      .exec();
    if (!experiment) {
      throw new NotFoundException('Experiment not found');
    }

    // Validate linked hypotheses before any mutation or audit write.
    const relinkedHypotheses =
      Array.isArray(dto.hypothesisIds) && dto.hypothesisIds.length > 0
        ? await this.findProjectHypotheses(project._id, dto.hypothesisIds)
        : null;

    // FR-019: Significant changes to experiment criteria after execution starts shall be recorded for auditability.
    const isStartedOrCompleted =
      experiment.status === 'in_progress' || experiment.status === 'completed';

    const criteriaChanged =
      typeof dto.successCriteria === 'string' &&
      dto.successCriteria.trim() !== experiment.successCriteria.trim();

    const metricsChanged =
      Array.isArray(dto.metrics) &&
      JSON.stringify(dto.metrics) !== JSON.stringify(experiment.metrics);

    if (isStartedOrCompleted && (criteriaChanged || metricsChanged)) {
      experiment.criteriaModifiedAfterStart = true;
      await this.auditModel.create({
        projectId: project._id,
        userId: new Types.ObjectId(userId),
        entityType: 'experiment',
        entityId: experiment._id.toString(),
        action: 'post_execution_criteria_modified',
        previousValue: {
          successCriteria: experiment.successCriteria,
          metrics: experiment.metrics,
          statusAtEdit: experiment.status,
        },
        newValue: {
          successCriteria: dto.successCriteria ?? experiment.successCriteria,
          metrics: dto.metrics ?? experiment.metrics,
        },
        reason:
          dto.criteriaChangeReason ||
          'Success criteria or metrics modified after experiment execution started (FR-019 audit record)',
      });
    }

    if (dto.title) experiment.title = dto.title.trim();
    if (dto.objective) experiment.objective = dto.objective.trim();
    if (dto.targetParticipants)
      experiment.targetParticipants = dto.targetParticipants.trim();
    if (Array.isArray(dto.executionSteps))
      experiment.executionSteps = dto.executionSteps;
    if (Array.isArray(dto.interviewOrTaskPrompts))
      experiment.interviewOrTaskPrompts = dto.interviewOrTaskPrompts;
    if (Array.isArray(dto.metrics)) experiment.metrics = dto.metrics;
    if (typeof dto.successCriteria === 'string')
      experiment.successCriteria = dto.successCriteria.trim();
    if (typeof dto.requiredEvidence === 'string')
      experiment.requiredEvidence = dto.requiredEvidence.trim();
    if (dto.effortLevel) experiment.effortLevel = dto.effortLevel;
    if (relinkedHypotheses) {
      experiment.hypothesisIds = relinkedHypotheses.map((h) => h._id);
    }

    if (dto.status && dto.status !== experiment.status) {
      experiment.status = dto.status;
      if (dto.status === 'in_progress' && !experiment.startedAt) {
        experiment.startedAt = new Date();
      }
      if (dto.status === 'completed') {
        experiment.completedAt = new Date();
        // BR-08: If an experiment is completed without sufficient verified evidence,
        // linked hypotheses that are still 'testing' and lack verified evidence become 'inconclusive' (never 'supported').
        for (const hypId of experiment.hypothesisIds) {
          const verifiedCount = await this.evidenceModel
            .countDocuments({
              projectId: project._id,
              hypothesisIds: hypId,
              isVerifiedEvidence: true,
            })
            .exec();
          if (verifiedCount === 0) {
            await this.hypothesisModel
              .updateOne(
                { _id: hypId, projectId: project._id, status: 'testing' },
                { $set: { status: 'inconclusive' } },
              )
              .exec();
          }
        }
      }
    }

    await experiment.save();
    return experiment;
  }

  /**
   * Resolves client- or agent-supplied hypothesis ids, rejecting malformed ids and ids
   * that do not belong to this project (NFR-001) instead of silently dropping them.
   */
  private async findProjectHypotheses(
    projectObjectId: Types.ObjectId,
    rawIds: string[],
  ): Promise<HypothesisDocument[]> {
    const uniqueIds = Array.from(new Set(rawIds.map((id) => String(id))));
    const invalid = uniqueIds.filter((id) => !Types.ObjectId.isValid(id));
    if (invalid.length > 0) {
      throw new BadRequestException(`Invalid hypothesis id(s): ${invalid.join(', ')}`);
    }
    const hypotheses = await this.hypothesisModel
      .find({
        _id: { $in: uniqueIds.map((id) => new Types.ObjectId(id)) },
        projectId: projectObjectId,
      })
      .exec();
    if (hypotheses.length === 0) {
      throw new BadRequestException('No valid hypotheses found in this project');
    }
    if (hypotheses.length !== uniqueIds.length) {
      throw new BadRequestException(
        'One or more linked hypotheses do not exist in this workspace',
      );
    }
    return hypotheses;
  }

  async deleteExperiment(projectId: string, experimentId: string, userId: string) {
    const project = await this.projectsService.verifyProjectOwnership(projectId, userId);
    const deleted = await this.experimentModel
      .findOneAndDelete({ _id: experimentId, projectId: project._id })
      .exec();
    if (!deleted) {
      throw new NotFoundException('Experiment not found');
    }
    return { deleted: true, experimentId };
  }
}
