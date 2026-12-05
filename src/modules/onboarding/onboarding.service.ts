import { BadRequestException, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  BusinessCategory,
  computeRiskScore,
  DevelopmentStage,
  FounderProfile,
  FounderProfileDocument,
  Hypothesis,
  HypothesisDocument,
  IdeaBrief,
  IdeaBriefDocument,
  IdeaProject,
  IdeaProjectDocument,
  OnboardingSurvey,
  OnboardingSurveyDocument,
  SurveyNodeOverride,
  SurveyNodeOverrideDocument,
  User,
  UserDocument,
} from '../../schemas';
import { MethodologyService } from '../methodology/methodology.service';
import { ScorecardStateMap } from '../projects/scorecard-defaults';
import {
  ADAPTIVE_SURVEY_NODES,
  SurveyQuestionNode,
} from './onboarding-question-tree.data';

/** A workspace built from an idea story the coach completed in chat. */
export interface ChatStoryWorkspaceInput {
  /** Pre-allocated id so the chat thread can claim it before anything is written. */
  projectId: Types.ObjectId;
  title: string;
  shortSummary: string;
  category: BusinessCategory;
  stage: DevelopmentStage;
  /** Self-assessed IdeaEvidence Framework scorecard (every parameter unverified). */
  scorecard: ScorecardStateMap;
  brief: {
    rawDescription: string;
    problemStatement: string;
    targetAudience: string;
    valueProposition: string;
    existingAlternatives: string;
    revenueHypothesis: string;
    keyConstraints: string;
    clarificationQa: { question: string; answer: string }[];
  };
  hypotheses: {
    statement: string;
    dimension: 'desirability' | 'feasibility' | 'viability';
    impact: 'low' | 'medium' | 'high';
    uncertainty: 'low' | 'medium' | 'high';
    recommendedTestMethod?: string;
    successCriterion?: string;
  }[];
  founderGoal?: string;
}

export interface SubmitSurveyAnswerDto {
  questionId: string;
  selectedOptionId?: string;
  customAnswerText?: string;
}

@Injectable()
export class OnboardingService {
  private readonly logger = new Logger(OnboardingService.name);
  private customNodesOverlay: Record<string, SurveyQuestionNode> = {};

  constructor(
    @InjectModel(OnboardingSurvey.name)
    private readonly surveyModel: Model<OnboardingSurveyDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(FounderProfile.name)
    private readonly profileModel: Model<FounderProfileDocument>,
    @InjectModel(IdeaProject.name)
    private readonly projectModel: Model<IdeaProjectDocument>,
    @InjectModel(IdeaBrief.name)
    private readonly briefModel: Model<IdeaBriefDocument>,
    @InjectModel(Hypothesis.name)
    private readonly hypothesisModel: Model<HypothesisDocument>,
    private readonly methodologyService: MethodologyService,
    @Optional()
    @InjectModel(SurveyNodeOverride.name)
    private readonly overrideModel?: Model<SurveyNodeOverrideDocument>,
  ) {}

  async onModuleInit() {
    if (!this.overrideModel) return;
    try {
      const saved = await this.overrideModel.find().lean().exec();
      for (const doc of saved) {
        if (doc?.nodeId && doc?.node && typeof doc.node === 'object') {
          this.customNodesOverlay[doc.nodeId] = doc.node as SurveyQuestionNode;
        }
      }
    } catch {
      // ignore startup read failure in isolated test contexts
    }
  }

  private getNode(nodeId: string): SurveyQuestionNode | null {
    return (
      this.customNodesOverlay[nodeId] || ADAPTIVE_SURVEY_NODES[nodeId] || null
    );
  }

  async getOrCreateState(userId: string) {
    const uObjId = new Types.ObjectId(userId);
    let survey = await this.surveyModel.findOne({ userId: uObjId }).exec();
    if (!survey) {
      survey = await this.surveyModel.create({
        userId: uObjId,
        status: 'in_progress',
        isMinimizedToCorner: false,
        currentQuestionId: 'founder_starting_point',
        visitedNodeHistory: ['founder_starting_point'],
        currentStepIndex: 1,
        estimatedTotalSteps: 11,
        completionPercentage: 8,
        answers: [],
        dynamicContext: {},
        lastActiveAt: new Date(),
      });
    }

    return this.formatSurveyResponse(survey);
  }

  async startFromChatPrompt(userId: string, promptText: string) {
    const uObjId = new Types.ObjectId(userId);
    let survey = await this.surveyModel.findOne({ userId: uObjId }).exec();
    const cleaned = (promptText || '').trim();

    // Extract a short topic & inferred target customer from the user's Lovable-style chat input
    const dynamicContext = this.extractTopicAndAudience(cleaned);

    if (!survey) {
      survey = await this.surveyModel.create({
        userId: uObjId,
        initialChatPrompt: cleaned,
        status: 'in_progress',
        isMinimizedToCorner: false,
        currentQuestionId: 'founder_starting_point',
        visitedNodeHistory: ['founder_starting_point'],
        currentStepIndex: 1,
        estimatedTotalSteps: 11,
        completionPercentage: 8,
        answers: [],
        dynamicContext,
        lastActiveAt: new Date(),
      });
    } else {
      if (cleaned) {
        survey.initialChatPrompt = cleaned;
        survey.dynamicContext = {
          ...(survey.dynamicContext || {}),
          ...dynamicContext,
        };
      }
      if (survey.status === 'completed') {
        // Starting a fresh idea from the chat resets the survey for the new idea
        survey.status = 'in_progress';
        survey.projectId = undefined;
        survey.currentQuestionId = 'idea_category';
        survey.visitedNodeHistory = ['idea_category'];
        survey.currentStepIndex = 4;
        survey.completionPercentage = 35;
        survey.answers = survey.answers.filter((a) =>
          [
            'founder_starting_point',
            'founder_primary_goal',
            'founder_time_commitment',
          ].includes(a.questionId),
        );
      }
      survey.isMinimizedToCorner = false;
      survey.lastActiveAt = new Date();
      await survey.save();
    }

    await this.userModel
      .findByIdAndUpdate(uObjId, {
        $set: { currentProcessStage: `survey:${survey.currentQuestionId}` },
      })
      .exec();

    return this.formatSurveyResponse(survey);
  }

  async submitAnswer(userId: string, dto: SubmitSurveyAnswerDto) {
    const uObjId = new Types.ObjectId(userId);
    const survey = await this.surveyModel.findOne({ userId: uObjId }).exec();
    if (!survey) {
      throw new BadRequestException('Survey session not initialized');
    }

    const node = this.getNode(dto.questionId || survey.currentQuestionId);
    if (!node) {
      throw new BadRequestException('Question node not found');
    }

    let nextNodeId = node.defaultNextNodeId;
    let answerText = '';
    let selectedOptionId = dto.selectedOptionId || 'custom';
    let isCustomInput = false;

    if (node.type === 'milestone') {
      answerText = 'Continue';
      selectedOptionId = 'continue';
      nextNodeId = node.defaultNextNodeId;
    } else if (dto.customAnswerText?.trim()) {
      isCustomInput = true;
      selectedOptionId = 'something_else';
      answerText = dto.customAnswerText.trim();
      nextNodeId = node.defaultNextNodeId;
    } else {
      const opt = node.options.find((o) => o.id === dto.selectedOptionId);
      if (!opt) {
        throw new BadRequestException('Please select an option or enter a response');
      }
      answerText = opt.title;
      nextNodeId = opt.nextNodeId || node.defaultNextNodeId;

      if (opt.mapsToCategory) {
        survey.dynamicContext = {
          ...(survey.dynamicContext || {}),
          category: opt.mapsToCategory,
        };
      }
      if (opt.mapsToStage) {
        survey.dynamicContext = {
          ...(survey.dynamicContext || {}),
          stage: opt.mapsToStage,
        };
      }
    }

    // Save or replace answer for this questionId
    const existingIdx = survey.answers.findIndex(
      (a) => a.questionId === node.id,
    );
    const answerRecord = {
      questionId: node.id,
      questionPrompt: this.interpolatePrompt(node.prompt, survey),
      selectedOptionId,
      answerText,
      isCustomInput,
      answeredAt: new Date(),
    };

    if (existingIdx >= 0) {
      survey.answers[existingIdx] = answerRecord;
    } else {
      survey.answers.push(answerRecord);
    }

    survey.lastActiveAt = new Date();
    survey.dropOffEmailStatus = 'none'; // Reset drop-off trigger since user is actively progressing

    if (nextNodeId === 'COMPLETED') {
      return this.completeSurveyAndBuildWorkspace(survey, userId);
    }

    survey.currentQuestionId = nextNodeId;
    if (!survey.visitedNodeHistory.includes(nextNodeId)) {
      survey.visitedNodeHistory.push(nextNodeId);
    }
    survey.currentStepIndex = survey.visitedNodeHistory.length;
    survey.completionPercentage = Math.min(
      95,
      Math.round(
        (survey.currentStepIndex / (survey.estimatedTotalSteps || 11)) * 100,
      ),
    );

    await survey.save();
    await this.userModel
      .findByIdAndUpdate(uObjId, {
        $set: { currentProcessStage: `survey:${survey.currentQuestionId}` },
      })
      .exec();

    return this.formatSurveyResponse(survey);
  }

  async stepBack(userId: string) {
    const uObjId = new Types.ObjectId(userId);
    const survey = await this.surveyModel.findOne({ userId: uObjId }).exec();
    if (!survey || survey.visitedNodeHistory.length <= 1) {
      return this.getOrCreateState(userId);
    }

    survey.visitedNodeHistory.pop();
    const prevNodeId =
      survey.visitedNodeHistory[survey.visitedNodeHistory.length - 1] ||
      'founder_starting_point';
    survey.currentQuestionId = prevNodeId;
    survey.currentStepIndex = survey.visitedNodeHistory.length;
    survey.completionPercentage = Math.max(
      8,
      Math.round(
        (survey.currentStepIndex / (survey.estimatedTotalSteps || 11)) * 100,
      ),
    );
    survey.lastActiveAt = new Date();
    await survey.save();

    return this.formatSurveyResponse(survey);
  }

  async toggleMinimizeToCorner(userId: string, minimized: boolean) {
    const uObjId = new Types.ObjectId(userId);
    let survey = await this.surveyModel
      .findOneAndUpdate(
        { userId: uObjId },
        { $set: { isMinimizedToCorner: minimized, lastActiveAt: new Date() } },
        { new: true },
      )
      .exec();

    if (!survey) {
      await this.getOrCreateState(userId);
      survey = await this.surveyModel
        .findOneAndUpdate(
          { userId: uObjId },
          { $set: { isMinimizedToCorner: minimized, lastActiveAt: new Date() } },
          { new: true },
        )
        .exec();
    }

    if (survey) {
      await this.userModel
        .findByIdAndUpdate(uObjId, {
          $set: {
            currentProcessStage: minimized
              ? `minimized_at:${survey.currentQuestionId}`
              : `survey:${survey.currentQuestionId}`,
          },
        })
        .exec();
    }
    return this.formatSurveyResponse(survey!);
  }

  async importCustomQuestionTree(nodes: SurveyQuestionNode[]) {
    if (!Array.isArray(nodes) || nodes.length === 0) {
      throw new BadRequestException('Provide a non-empty array of survey nodes');
    }
    for (const node of nodes) {
      if (node.id && node.prompt) {
        this.customNodesOverlay[node.id] = node;
        if (this.overrideModel) {
          await this.overrideModel
            .findOneAndUpdate(
              { nodeId: node.id },
              { $set: { nodeId: node.id, node } },
              { upsert: true, new: true },
            )
            .exec();
        }
      }
    }
    return {
      importedCount: Object.keys(this.customNodesOverlay).length,
      activeNodeIds: Object.keys({
        ...ADAPTIVE_SURVEY_NODES,
        ...this.customNodesOverlay,
      }),
    };
  }

  async getQuestionTreeForAdmin() {
    if (this.overrideModel) {
      const saved = await this.overrideModel.find().lean().exec();
      for (const doc of saved) {
        if (doc?.nodeId && doc?.node) {
          this.customNodesOverlay[doc.nodeId] = doc.node as SurveyQuestionNode;
        }
      }
    }

    const merged: Record<string, SurveyQuestionNode> = {
      ...ADAPTIVE_SURVEY_NODES,
      ...this.customNodesOverlay,
    };

    const incomingMap = new Map<string, Set<string>>();
    for (const n of Object.values(merged)) {
      const targets = [
        n.defaultNextNodeId,
        ...(n.options || []).map((o) => o.nextNodeId),
      ].filter(Boolean);
      for (const t of targets) {
        if (!incomingMap.has(t)) incomingMap.set(t, new Set());
        incomingMap.get(t)!.add(n.id);
      }
    }

    return {
      entryNodeId: 'founder_starting_point',
      nodes: Object.values(merged).map((node) => ({
        ...node,
        isCustomized: Boolean(this.customNodesOverlay[node.id]),
        incomingFrom: Array.from(incomingMap.get(node.id) || []),
      })),
    };
  }

  async updateQuestionNode(nodeId: string, patch: Partial<SurveyQuestionNode>) {
    const existing = this.getNode(nodeId);
    if (!existing) {
      throw new BadRequestException(`Question node "${nodeId}" not found`);
    }

    const prompt =
      typeof patch.prompt === 'string' ? patch.prompt.trim() : existing.prompt;
    if (!prompt || prompt.length < 4) {
      throw new BadRequestException('Question prompt must be at least 4 characters');
    }

    const nextOptions = Array.isArray(patch.options)
      ? patch.options.map((opt, idx) => {
          const title = String(opt.title || '').trim();
          if (!title) {
            throw new BadRequestException(
              `Option #${idx + 1} title cannot be empty`,
            );
          }
          return {
            id: String(opt.id || `opt_${idx + 1}`).trim(),
            number: Number(opt.number) || idx + 1,
            title,
            subtitle: opt.subtitle ? String(opt.subtitle).trim() : '',
            tag: opt.tag ? String(opt.tag).trim() : undefined,
            nextNodeId: String(
              opt.nextNodeId || existing.defaultNextNodeId,
            ).trim(),
            mapsToCategory: opt.mapsToCategory,
            mapsToStage: opt.mapsToStage,
          };
        })
      : existing.options;

    const updated: SurveyQuestionNode = {
      ...existing,
      prompt,
      subtext:
        typeof patch.subtext === 'string'
          ? patch.subtext.trim()
          : existing.subtext,
      allowCustomInput:
        typeof patch.allowCustomInput === 'boolean'
          ? patch.allowCustomInput
          : existing.allowCustomInput,
      customInputPlaceholder:
        typeof patch.customInputPlaceholder === 'string'
          ? patch.customInputPlaceholder.trim()
          : existing.customInputPlaceholder,
      defaultNextNodeId:
        typeof patch.defaultNextNodeId === 'string' &&
        patch.defaultNextNodeId.trim()
          ? patch.defaultNextNodeId.trim()
          : existing.defaultNextNodeId,
      options: nextOptions,
    };

    this.customNodesOverlay[nodeId] = updated;
    if (this.overrideModel) {
      await this.overrideModel
        .findOneAndUpdate(
          { nodeId },
          { $set: { nodeId, node: updated } },
          { upsert: true, new: true },
        )
        .exec();
    }

    return {
      ...updated,
      isCustomized: true,
    };
  }

  async resetQuestionNode(nodeId: string) {
    const builtIn = ADAPTIVE_SURVEY_NODES[nodeId];
    if (!builtIn) {
      throw new BadRequestException(
        `No built-in default found for question "${nodeId}"`,
      );
    }
    delete this.customNodesOverlay[nodeId];
    if (this.overrideModel) {
      await this.overrideModel.deleteOne({ nodeId }).exec();
    }
    return {
      ...builtIn,
      isCustomized: false,
    };
  }

  async resetSurvey(userId: string, initialPrompt?: string) {
    const uObjId = new Types.ObjectId(userId);
    const clean = (initialPrompt || '').trim();
    const dynamicContext = this.extractTopicAndAudience(clean);

    const setPayload: Record<string, any> = {
      status: 'in_progress',
      isMinimizedToCorner: false,
      currentQuestionId: 'founder_starting_point',
      visitedNodeHistory: ['founder_starting_point'],
      currentStepIndex: 1,
      estimatedTotalSteps: 11,
      completionPercentage: 8,
      answers: [],
      dynamicContext,
      synthesizedMission: '',
      dropOffEmailStatus: 'none',
      lastActiveAt: new Date(),
    };

    const setOnInsertPayload: Record<string, any> = {
      userId: uObjId,
    };

    if (clean) {
      setPayload.initialChatPrompt = clean;
    } else {
      setOnInsertPayload.initialChatPrompt = '';
    }

    const survey = await this.surveyModel
      .findOneAndUpdate(
        { userId: uObjId },
        {
          $set: setPayload,
          $unset: { projectId: '' },
          $setOnInsert: setOnInsertPayload,
        },
        { new: true, upsert: true, setDefaultsOnInsert: true },
      )
      .exec();

    return this.formatSurveyResponse(survey);
  }

  generateCustomScenarios(questionId: string, customInput: string) {
    const clean = (customInput || '').trim();
    const snippet = clean.length > 48 ? clean.slice(0, 45) + '...' : clean;
    return {
      questionId,
      customInput: clean,
      scenarios: [
        {
          id: 'scenario_pain_urgent',
          number: 1,
          title: `Urgent recurring pain around "${snippet}"`,
          subtitle: 'Customers hit this bottleneck weekly and lose time or revenue',
        },
        {
          id: 'scenario_niche_segment',
          number: 2,
          title: `Focused niche workflow for "${snippet}"`,
          subtitle: 'A specific early-adopter segment is underserved by generic tools',
        },
        {
          id: 'scenario_paid_pilot',
          number: 3,
          title: `Direct paid pilot test for "${snippet}"`,
          subtitle: 'Validate willingness to pay before building automation',
        },
      ],
    };
  }

  generateSystemWorkspaceName(ideaText: string): {
    shortName: string;
    fullName: string;
  } {
    const clean = (ideaText || '').trim();
    const low = clean.toLowerCase();
    if (low.includes('cold brew') || low.includes('coffee')) {
      return {
        shortName: 'BrewLoop',
        fullName: 'BrewLoop — Local Cold Brew Refills',
      };
    }
    if (low.includes('dental') || low.includes('clinic')) {
      return {
        shortName: 'DentFlow',
        fullName: 'DentFlow — Clinic Inventory Tracker',
      };
    }
    if (
      low.includes('voice') ||
      low.includes('contractor') ||
      low.includes('electrician')
    ) {
      return {
        shortName: 'QuotePulse',
        fullName: 'QuotePulse — Voice CRM for Contractors',
      };
    }
    const words = clean
      .replace(/[^a-zA-Z0-9 ]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 3);
    const base = words[0]
      ? words[0][0].toUpperCase() + words[0].slice(1, 9).toLowerCase()
      : 'Venture';
    const shortName = `${base}Lab`;
    const subtitle =
      clean.length > 42
        ? clean.slice(0, 42).trim() + '...'
        : clean || 'New Validation Workspace';
    return { shortName, fullName: `${shortName} — ${subtitle}` };
  }

  /**
   * Creates a validation workspace from an idea story completed in the coach chat: project
   * (with the story's self-assessed scorecard), brief, starter hypotheses, and framework
   * recommendations. Rolls back the core records if any of them fail, then marks the founder's
   * onboarding complete so the assessment dock and drop-off reminders stop.
   */
  async createWorkspaceFromChatStory(userId: string, input: ChatStoryWorkspaceInput) {
    const uObjId = new Types.ObjectId(userId);
    const projectId = input.projectId;

    const project = await this.projectModel.create({
      _id: projectId,
      ownerId: uObjId,
      title: input.title,
      shortSummary: input.shortSummary,
      category: input.category,
      stage: input.stage,
      status: 'active',
      currentStep: 2,
      scorecard: input.scorecard,
    });

    try {
      await this.briefModel.create({
        projectId,
        ...input.brief,
        targetMarket: '',
        clarificationQa: input.brief.clarificationQa.map((qa) => ({
          ...qa,
          askedAt: new Date(),
        })),
        version: 1,
      });
      if (input.hypotheses.length > 0) {
        await this.hypothesisModel.insertMany(
          input.hypotheses.map((h) => ({
            projectId,
            statement: h.statement,
            dimension: h.dimension,
            impact: h.impact,
            uncertainty: h.uncertainty,
            riskScore: computeRiskScore(h.impact, h.uncertainty),
            recommendedTestMethod: h.recommendedTestMethod || '',
            successCriterion: h.successCriterion || '',
            status: 'untested',
            origin: 'ai_suggested',
          })),
        );
      }
    } catch (err) {
      await Promise.all([
        this.projectModel.deleteOne({ _id: projectId }).exec(),
        this.briefModel.deleteMany({ projectId }).exec(),
        this.hypothesisModel.deleteMany({ projectId }).exec(),
      ]).catch(() => undefined);
      throw err;
    }

    try {
      await this.methodologyService.generateProjectRecommendations(projectId.toString(), userId);
    } catch (err) {
      this.logger.warn(`Framework recommendations failed for ${projectId}: ${String(err)}`);
    }

    try {
      await Promise.all([
        this.surveyModel
          .updateOne(
            { userId: uObjId, status: 'in_progress' },
            {
              $set: {
                status: 'completed',
                projectId,
                completionPercentage: 100,
                isMinimizedToCorner: false,
                dropOffEmailStatus: 'completed',
                lastActiveAt: new Date(),
              },
            },
          )
          .exec(),
        this.profileModel
          .findOneAndUpdate(
            { userId: uObjId },
            {
              $set: { onboardingCompleted: true },
              ...(input.founderGoal ? { $addToSet: { founderGoals: input.founderGoal } } : {}),
            },
            { upsert: true },
          )
          .exec(),
        this.userModel
          .findByIdAndUpdate(uObjId, {
            $set: { currentProcessStage: 'validation_workspace_active' },
          })
          .exec(),
      ]);
    } catch (err) {
      this.logger.warn(`Could not mark onboarding complete for ${userId}: ${String(err)}`);
    }

    return project;
  }

  private async completeSurveyAndBuildWorkspace(
    survey: OnboardingSurveyDocument,
    userId: string,
  ) {
    const uObjId = new Types.ObjectId(userId);
    const ansMap = new Map(
      survey.answers.map((a) => [a.questionId, a.answerText]),
    );

    const category = (survey.dynamicContext?.category ||
      'software') as BusinessCategory;
    const stage = (survey.dynamicContext?.stage ||
      'idea') as DevelopmentStage;
    const ideaTopic =
      survey.initialChatPrompt ||
      survey.dynamicContext?.ideaTopic ||
      ansMap.get('idea_category') ||
      'New Startup Concept';
    const targetCustomer =
      survey.dynamicContext?.targetCustomer || 'target customers';
    const targetGoal =
      ansMap.get('realistic_launch_target') ||
      'Interview 10 real target customers';
    const problemSolved =
      ansMap.get('problem_mechanism') || 'Solves a high-friction customer task';
    const triggerPain =
      ansMap.get('specific_pain_point') || 'Repetitive workflow bottleneck';
    const alternatives =
      ansMap.get('existing_alternatives') || 'Manual spreadsheets and workarounds';
    const revenuePlan =
      ansMap.get('monetization_model') || 'Recurring subscription';
    const extraNotes = ansMap.get('final_anything_else') || '';

    const synthesizedMission = `We have what we need. Your validation phases are ready — built around "${targetGoal.toLowerCase()}" for your ${category.replace('_', ' ')} helping ${targetCustomer}.`;

    const named = this.generateSystemWorkspaceName(
      survey.initialChatPrompt || ideaTopic,
    );
    const title = named.fullName;

    const project = await this.projectModel.create({
      ownerId: uObjId,
      title,
      shortSummary: `${problemSolved} for ${targetCustomer}. 30-day goal: ${targetGoal}.`,
      category,
      stage,
      status: 'active',
      currentStep: 2,
    });

    await this.briefModel.create({
      projectId: project._id,
      rawDescription: survey.initialChatPrompt || ideaTopic,
      problemStatement: `${problemSolved} — triggered by: ${triggerPain}.`,
      targetAudience: `${targetCustomer} (Founder connection: ${ansMap.get('founder_domain_connection') || 'Direct discovery'})`,
      targetMarket: `${category.replace('_', ' ')} market segment`,
      valueProposition: `${title} helps ${targetCustomer} ${problemSolved.toLowerCase()} better than ${alternatives.toLowerCase()}.`,
      existingAlternatives: alternatives,
      revenueHypothesis: `${revenuePlan} — 30-day milestone: ${targetGoal}`,
      keyConstraints: extraNotes,
      clarificationQa: survey.answers.map((a) => ({
        question: a.questionPrompt,
        answer: a.answerText,
        askedAt: a.answeredAt,
      })),
      version: 1,
    });

    // Generate 3 prioritized testable hypotheses (Desirability, Viability, Feasibility)
    await this.hypothesisModel.insertMany([
      {
        projectId: project._id,
        statement: `${targetCustomer} experience "${triggerPain}" frequently enough to actively switch from "${alternatives}".`,
        dimension: 'desirability',
        impact: 'high',
        uncertainty: 'high',
        riskScore: computeRiskScore('high', 'high'),
        recommendedTestMethod: 'Customer discovery interviews (10 target customers)',
        successCriterion:
          'At least 7 out of 10 interviewed participants confirm active pain and an existing workaround in the past 30 days.',
        status: 'untested',
        origin: 'ai_suggested',
      },
      {
        projectId: project._id,
        statement: `${targetCustomer} will commit to "${revenuePlan}" to achieve our 30-day target (${targetGoal}).`,
        dimension: 'viability',
        impact: 'high',
        uncertainty: 'high',
        riskScore: computeRiskScore('high', 'high'),
        recommendedTestMethod: 'Demand / willingness-to-pay smoke test',
        successCriterion: `Achieve "${targetGoal}" within 30 days of presenting the concrete offer.`,
        status: 'untested',
        origin: 'ai_suggested',
      },
      {
        projectId: project._id,
        statement: `We can deliver the core ${category.replace('_', ' ')} value proposition reliably within our weekly time budget (${ansMap.get('founder_time_commitment') || 'regular weekly pace'}).`,
        dimension: 'feasibility',
        impact: 'medium',
        uncertainty: 'medium',
        riskScore: computeRiskScore('medium', 'medium'),
        recommendedTestMethod: 'Concierge prototype / workflow walkthrough',
        successCriterion:
          'Deliver the core outcome end-to-end for the first 5 users without critical blockers.',
        status: 'untested',
        origin: 'ai_suggested',
      },
    ]);

    // Pre-generate hybrid framework recommendations for the new project
    await this.methodologyService.generateProjectRecommendations(
      project._id.toString(),
      userId,
    );

    survey.status = 'completed';
    survey.projectId = project._id;
    survey.completionPercentage = 100;
    survey.isMinimizedToCorner = false;
    survey.synthesizedMission = synthesizedMission;
    survey.dropOffEmailStatus = 'completed';
    survey.lastActiveAt = new Date();
    await survey.save();

    await this.profileModel
      .findOneAndUpdate(
        { userId: uObjId },
        {
          $set: {
            onboardingCompleted: true,
            founderGoals: [
              ansMap.get('founder_primary_goal') || 'Validate demand',
              targetGoal,
            ],
          },
        },
        { upsert: true },
      )
      .exec();

    await this.userModel
      .findByIdAndUpdate(uObjId, {
        $set: { currentProcessStage: 'validation_workspace_active' },
      })
      .exec();

    return this.formatSurveyResponse(survey);
  }

  private extractTopicAndAudience(text: string): {
    ideaTopic: string;
    targetCustomer: string;
  } {
    if (!text) {
      return {
        ideaTopic: 'your product',
        targetCustomer: 'your target users',
      };
    }
    const lower = text.toLowerCase();
    const audienceKeywords = [
      'freelancers',
      'students',
      'restaurants',
      'developers',
      'founders',
      'doctors',
      'clinics',
      'gyms',
      'teachers',
      'parents',
      'small businesses',
      'agencies',
      'creators',
      'drivers',
      'shoppers',
      'office workers',
    ];
    const matchedAudience =
      audienceKeywords.find((k) => lower.includes(k)) || 'your target customers';

    const shortTopic =
      text.length > 48 ? `"${text.slice(0, 45).trim()}..."` : `"${text}"`;

    return {
      ideaTopic: shortTopic,
      targetCustomer: matchedAudience,
    };
  }

  private interpolatePrompt(
    template: string,
    survey: OnboardingSurveyDocument,
  ): string {
    const ideaTopic =
      survey.dynamicContext?.ideaTopic ||
      (survey.initialChatPrompt
        ? `"${survey.initialChatPrompt.slice(0, 40)}"`
        : 'your product');
    const targetCustomer =
      survey.dynamicContext?.targetCustomer || 'your target users';

    return template
      .replace(/\{\{ideaTopic\}\}/g, ideaTopic)
      .replace(/\{\{targetCustomer\}\}/g, targetCustomer);
  }

  private formatSurveyResponse(survey: OnboardingSurveyDocument) {
    const rawNode = this.getNode(survey.currentQuestionId);
    const currentNode = rawNode
      ? {
          ...rawNode,
          prompt: this.interpolatePrompt(rawNode.prompt, survey),
        }
      : null;

    return {
      status: survey.status,
      projectId: survey.projectId?.toString() || null,
      initialChatPrompt: survey.initialChatPrompt,
      isMinimizedToCorner: survey.isMinimizedToCorner,
      currentQuestionId: survey.currentQuestionId,
      currentStepIndex: survey.currentStepIndex,
      estimatedTotalSteps: survey.estimatedTotalSteps,
      completionPercentage: survey.completionPercentage,
      canGoBack: (survey.visitedNodeHistory?.length || 0) > 1,
      currentNode,
      answers: survey.answers,
      synthesizedMission: survey.synthesizedMission,
      lastActiveAt: survey.lastActiveAt,
    };
  }
}
