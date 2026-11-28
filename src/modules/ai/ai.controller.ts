import {
  BadRequestException,
  Body,
  Controller,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CurrentUser, RequestUser } from '../../common/current-user.decorator';
import { JwtAuthGuard } from '../../common/jwt-auth.guard';
import {
  Evidence,
  EvidenceDocument,
  ExperimentResult,
  ExperimentResultDocument,
  ExperimentTemplate,
  ExperimentTemplateDocument,
  Hypothesis,
  HypothesisDocument,
} from '../../schemas';
import { ProjectsService } from '../projects/projects.service';
import { AiService } from './ai.service';

@UseGuards(JwtAuthGuard)
@Controller('projects/:projectId/ai')
export class AiController {
  constructor(
    private readonly aiService: AiService,
    private readonly projectsService: ProjectsService,
    @InjectModel(Hypothesis.name)
    private readonly hypothesisModel: Model<HypothesisDocument>,
    @InjectModel(ExperimentTemplate.name)
    private readonly templateModel: Model<ExperimentTemplateDocument>,
    @InjectModel(Evidence.name)
    private readonly evidenceModel: Model<EvidenceDocument>,
    @InjectModel(ExperimentResult.name)
    private readonly resultModel: Model<ExperimentResultDocument>,
  ) {}

  @Post('clarify')
  async generateClarificationQuestions(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
  ) {
    const { project, brief } = await this.projectsService.getProjectDetails(
      projectId,
      user.userId,
    );
    return this.aiService.generateClarificationQuestions(project, brief, user.userId);
  }

  @Post('synthesize-brief')
  async synthesizeBrief(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Body() body: { qaPairs?: Array<{ question: string; answer: string }> },
  ) {
    const { project, brief } = await this.projectsService.getProjectDetails(
      projectId,
      user.userId,
    );
    const qaPairs = body.qaPairs || brief.clarificationQa || [];
    if (Array.isArray(body.qaPairs) && body.qaPairs.length > 0) {
      await this.projectsService.updateBrief(projectId, user.userId, {
        clarificationQa: body.qaPairs.map((q) => ({
          question: q.question,
          answer: q.answer,
          askedAt: new Date(),
        })),
      });
    }
    return this.aiService.synthesizeBriefAndHypotheses(
      project,
      brief,
      qaPairs,
      user.userId,
    );
  }

  @Post('draft-experiment')
  async draftExperiment(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Body() body: { hypothesisId: string; templateSlug: string },
  ) {
    if (!body.hypothesisId || !body.templateSlug) {
      throw new BadRequestException('hypothesisId and templateSlug are required');
    }
    const { project, brief } = await this.projectsService.getProjectDetails(
      projectId,
      user.userId,
    );
    const hypothesis = await this.hypothesisModel
      .findOne({ _id: body.hypothesisId, projectId: project._id })
      .exec();
    if (!hypothesis) {
      throw new NotFoundException('Hypothesis not found in this project');
    }
    const template = await this.templateModel
      .findOne({ slug: body.templateSlug })
      .exec();
    if (!template) {
      throw new NotFoundException('Experiment template not found');
    }

    return this.aiService.draftExperimentFromTemplate(
      project,
      brief,
      hypothesis,
      template,
      user.userId,
    );
  }

  @Post('analyze-evidence')
  async analyzeEvidence(
    @CurrentUser() user: RequestUser,
    @Param('projectId') projectId: string,
    @Body() body: { hypothesisId: string; experimentId?: string },
  ) {
    if (!body.hypothesisId) {
      throw new BadRequestException('hypothesisId is required');
    }
    const { project } = await this.projectsService.getProjectDetails(
      projectId,
      user.userId,
    );
    const hypothesis = await this.hypothesisModel
      .findOne({ _id: body.hypothesisId, projectId: project._id })
      .exec();
    if (!hypothesis) {
      throw new NotFoundException('Hypothesis not found in this project');
    }

    const evidenceList = await this.evidenceModel
      .find({
        projectId: project._id,
        hypothesisIds: hypothesis._id,
      })
      .sort({ observedAt: -1 })
      .exec();

    const analysis = await this.aiService.analyzeEvidenceForHypothesis(
      project,
      hypothesis,
      evidenceList,
      user.userId,
    );

    if (body.experimentId) {
      await this.resultModel.findOneAndUpdate(
        { projectId: project._id, experimentId: body.experimentId },
        {
          $set: {
            respondentCount: evidenceList.reduce(
              (acc, e) => acc + (e.participantCount || 0),
              0,
            ),
            verifiedObservations: analysis.verifiedObservations,
            aiInterpretations: analysis.aiInterpretations,
            conflictingFindings: analysis.conflictingFindings,
            remainingUncertainties: analysis.remainingUncertainties,
            linkedEvidenceIds: evidenceList.map((e) => e._id),
            recommendedOutcome: analysis.recommendedOutcome,
          },
        },
        { upsert: true, new: true },
      );
    }

    return analysis;
  }
}
