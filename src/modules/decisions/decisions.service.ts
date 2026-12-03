import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  AuditEvent,
  AuditEventDocument,
  DecisionOutcome,
  Evidence,
  EvidenceDocument,
  Experiment,
  ExperimentDocument,
  FrameworkRecommendation,
  FrameworkRecommendationDocument,
  Hypothesis,
  HypothesisDocument,
  ValidationDecision,
  ValidationDecisionDocument,
} from '../../schemas';
import { ProjectsService } from '../projects/projects.service';
import { computeProjectScorecard } from '../projects/scorecard-defaults';

export interface RecordDecisionDto {
  outcome: DecisionOutcome;
  founderRationale: string;
}

@Injectable()
export class DecisionsService {
  constructor(
    @InjectModel(Hypothesis.name)
    private readonly hypothesisModel: Model<HypothesisDocument>,
    @InjectModel(Experiment.name)
    private readonly experimentModel: Model<ExperimentDocument>,
    @InjectModel(Evidence.name)
    private readonly evidenceModel: Model<EvidenceDocument>,
    @InjectModel(FrameworkRecommendation.name)
    private readonly recommendationModel: Model<FrameworkRecommendationDocument>,
    @InjectModel(ValidationDecision.name)
    private readonly decisionModel: Model<ValidationDecisionDocument>,
    @InjectModel(AuditEvent.name)
    private readonly auditModel: Model<AuditEventDocument>,
    private readonly projectsService: ProjectsService,
  ) {}

  // Section 4.7, FR-023: Dashboard prioritizes learning progress rather than an arbitrary AI idea score
  async getProjectDashboard(projectId: string, userId: string) {
    const { project, brief } = await this.projectsService.getProjectDetails(
      projectId,
      userId,
    );

    const [hypotheses, experiments, evidence, decisions, auditEvents] =
      await Promise.all([
        this.hypothesisModel
          .find({ projectId: project._id })
          .sort({ riskScore: -1 })
          .exec(),
        this.experimentModel
          .find({ projectId: project._id })
          .sort({ createdAt: -1 })
          .exec(),
        this.evidenceModel
          .find({ projectId: project._id })
          .sort({ observedAt: -1 })
          .exec(),
        this.decisionModel
          .find({ projectId: project._id })
          .sort({ decidedAt: -1 })
          .exec(),
        this.auditModel
          .find({ projectId: project._id })
          .sort({ createdAt: -1 })
          .limit(20)
          .exec(),
      ]);

    const statusCounts = {
      untested: hypotheses.filter((h) => h.status === 'untested').length,
      testing: hypotheses.filter((h) => h.status === 'testing').length,
      supported: hypotheses.filter((h) => h.status === 'supported').length,
      contradicted: hypotheses.filter((h) => h.status === 'contradicted').length,
      inconclusive: hypotheses.filter((h) => h.status === 'inconclusive').length,
    };

    const dimensionBreakdown = {
      desirability: hypotheses.filter((h) => h.dimension === 'desirability').length,
      feasibility: hypotheses.filter((h) => h.dimension === 'feasibility').length,
      viability: hypotheses.filter((h) => h.dimension === 'viability').length,
    };

    const unresolvedCriticalRisks = hypotheses.filter(
      (h) => h.riskScore >= 6 && h.status !== 'supported',
    );
    const verifiedEvidence = evidence.filter((e) => e.isVerifiedEvidence);
    const unverifiedEvidence = evidence.filter((e) => !e.isVerifiedEvidence);

    const nextAction = this.determineNextRecommendedAction({
      brief,
      hypotheses,
      experiments,
      verifiedEvidenceCount: verifiedEvidence.length,
      decisionsCount: decisions.length,
    });

    const systemDecisionEvaluation = this.computeSystemDecisionRecommendation(
      hypotheses,
      verifiedEvidence,
    );

    return {
      project,
      brief,
      scorecard: computeProjectScorecard(project.scorecard),
      progressSummary: {
        totalHypotheses: hypotheses.length,
        statusCounts,
        dimensionBreakdown,
        unresolvedCriticalRisksCount: unresolvedCriticalRisks.length,
        highestRiskUntested: unresolvedCriticalRisks[0] || null,
        totalExperiments: experiments.length,
        completedExperiments: experiments.filter((e) => e.status === 'completed')
          .length,
        inProgressExperiments: experiments.filter(
          (e) => e.status === 'in_progress' || e.status === 'ready',
        ).length,
        totalEvidenceCount: evidence.length,
        verifiedEvidenceCount: verifiedEvidence.length,
        unverifiedEvidenceCount: unverifiedEvidence.length,
      },
      nextRecommendedAction: nextAction,
      systemDecisionEvaluation,
      latestDecision: decisions[0] || null,
      decisionHistory: decisions,
      recentAuditEvents: auditEvents,
    };
  }

  computeSystemDecisionRecommendation(
    hypotheses: HypothesisDocument[],
    verifiedEvidence: EvidenceDocument[],
  ): {
    systemRecommendation: DecisionOutcome;
    systemRationale: string;
    recommendedNextActions: string[];
  } {
    if (hypotheses.length === 0 || verifiedEvidence.length === 0) {
      return {
        systemRecommendation: 'test_further',
        systemRationale:
          'No verified real-world evidence has been collected yet (BR-01). The platform cannot recommend Proceeding until critical assumptions are tested with real customers.',
        recommendedNextActions: [
          'Generate or refine testable hypotheses across Desirability, Feasibility, and Viability.',
          'Run your first Customer Interview or Demand experiment on the highest-risk assumption.',
          'Record verified participant observations or quantitative metrics.',
        ],
      };
    }

    const highRisk = hypotheses.filter((h) => h.riskScore >= 6);
    const highRiskContradicted = highRisk.filter((h) => h.status === 'contradicted');
    const highRiskSupported = highRisk.filter((h) => h.status === 'supported');
    const highRiskUnresolved = highRisk.filter(
      (h) => h.status === 'untested' || h.status === 'testing' || h.status === 'inconclusive',
    );

    const allContradicted = hypotheses.filter((h) => h.status === 'contradicted');

    // If all or multiple core desirability & viability hypotheses are contradicted
    if (highRiskContradicted.length >= 2 && highRiskSupported.length === 0) {
      return {
        systemRecommendation: 'stop',
        systemRationale: `${highRiskContradicted.length} critical high-risk hypotheses were directly contradicted by verified real-world evidence with zero supported critical hypotheses. Continuing with the current concept without a fundamental rethink risks wasted investment.`,
        recommendedNextActions: [
          'Document key learnings from the contradicted experiments.',
          'Archive this concept or start a new validation project targeting a more urgent problem discovery discovered during interviews.',
        ],
      };
    }

    if (highRiskContradicted.length >= 1 || allContradicted.length >= 1) {
      return {
        systemRecommendation: 'pivot',
        systemRationale: `${allContradicted.length} hypothesis/hypotheses were contradicted by real-world evidence, while other areas showed signal. Evidence suggests pivoting the target customer segment, value proposition, or pricing model.`,
        recommendedNextActions: [
          'Revise the Idea Brief to reflect what real participants actually valued or struggled with.',
          'Replace the contradicted hypothesis with a pivoted hypothesis and run a targeted follow-up test.',
        ],
      };
    }

    if (highRisk.length > 0 && highRiskUnresolved.length === 0 && highRiskSupported.length > 0) {
      return {
        systemRecommendation: 'proceed',
        systemRationale: `All ${highRiskSupported.length} high-risk hypotheses are supported by ${verifiedEvidence.length} verified real-world evidence record(s) with zero contradicted critical assumptions.`,
        recommendedNextActions: [
          'Proceed to the next development or pilot investment stage.',
          'Define operational and unit-economics milestones for your initial customer cohort.',
        ],
      };
    }

    return {
      systemRecommendation: 'test_further',
      systemRationale: `${highRiskUnresolved.length} high-risk hypothesis/hypotheses remain untested, in progress, or inconclusive (${highRiskSupported.length} supported so far). Collect more verified evidence before committing major capital.`,
      recommendedNextActions: [
        `Complete experiments for the remaining ${highRiskUnresolved.length} high-risk assumption(s).`,
        'Ensure at least one desirability and one viability hypothesis have verified evidence.',
      ],
    };
  }

  // FR-024, FR-025, BR-05, US-11: Record founder decision distinctly from system recommendation
  async recordDecision(projectId: string, userId: string, dto: RecordDecisionDto) {
    if (
      !dto.outcome ||
      !['proceed', 'pivot', 'test_further', 'stop'].includes(dto.outcome)
    ) {
      throw new BadRequestException(
        'Outcome must be one of: proceed, pivot, test_further, stop',
      );
    }
    if (!dto.founderRationale?.trim()) {
      throw new BadRequestException(
        'Founder rationale is required when recording a validation decision (FR-024)',
      );
    }

    const { project, brief } = await this.projectsService.getProjectDetails(
      projectId,
      userId,
    );
    const [hypotheses, evidence, experiments] = await Promise.all([
      this.hypothesisModel.find({ projectId: project._id }).exec(),
      this.evidenceModel.find({ projectId: project._id }).exec(),
      this.experimentModel.find({ projectId: project._id }).exec(),
    ]);

    const verifiedEvidence = evidence.filter((e) => e.isVerifiedEvidence);
    const evaluation = this.computeSystemDecisionRecommendation(
      hypotheses,
      verifiedEvidence,
    );

    const snapshotSummary = {
      projectTitle: project.title,
      category: project.category,
      stage: project.stage,
      problemStatement: brief.problemStatement,
      targetAudience: brief.targetAudience,
      valueProposition: brief.valueProposition,
      totalHypotheses: hypotheses.length,
      supportedHypotheses: hypotheses.filter((h) => h.status === 'supported').length,
      contradictedHypotheses: hypotheses.filter((h) => h.status === 'contradicted')
        .length,
      inconclusiveHypotheses: hypotheses.filter((h) => h.status === 'inconclusive')
        .length,
      untestedHypotheses: hypotheses.filter(
        (h) => h.status === 'untested' || h.status === 'testing',
      ).length,
      completedExperimentsCount: experiments.filter((e) => e.status === 'completed')
        .length,
      verifiedEvidenceCount: verifiedEvidence.length,
      unverifiedEvidenceCount: evidence.length - verifiedEvidence.length,
      knownLimitations: verifiedEvidence
        .filter((e) => e.limitations?.trim())
        .map((e) => e.limitations),
    };

    const decision = await this.decisionModel.create({
      projectId: project._id,
      outcome: dto.outcome,
      systemRecommendation: evaluation.systemRecommendation,
      systemRationale: evaluation.systemRationale,
      founderRationale: dto.founderRationale.trim(),
      recommendedNextActions: evaluation.recommendedNextActions,
      linkedHypothesisIds: hypotheses.map((h) => h._id),
      linkedEvidenceIds: verifiedEvidence.map((e) => e._id),
      snapshotSummary,
      decidedAt: new Date(),
    });

    await this.auditModel.create({
      projectId: project._id,
      userId: new Types.ObjectId(userId),
      entityType: 'decision',
      entityId: decision._id.toString(),
      action: 'validation_decision_recorded',
      previousValue: { systemRecommendation: evaluation.systemRecommendation },
      newValue: {
        founderOutcome: dto.outcome,
        matchesSystemRecommendation:
          dto.outcome === evaluation.systemRecommendation,
      },
      reason: dto.founderRationale.trim(),
    });

    return decision;
  }

  // FR-025: In-app validation summary report containing tested assumptions, evidence, limitations, and decisions
  async getValidationSummaryReport(projectId: string, userId: string) {
    const dashboard = await this.getProjectDashboard(projectId, userId);
    const { project } = dashboard;

    const [hypotheses, experiments, evidence, recommendations] = await Promise.all([
      this.hypothesisModel
        .find({ projectId: project._id })
        .sort({ riskScore: -1 })
        .exec(),
      this.experimentModel.find({ projectId: project._id }).exec(),
      this.evidenceModel.find({ projectId: project._id }).exec(),
      this.recommendationModel.find({ projectId: project._id }).exec(),
    ]);

    return {
      generatedAt: new Date(),
      project: dashboard.project,
      brief: dashboard.brief,
      progressSummary: dashboard.progressSummary,
      hypotheses,
      recommendations,
      experiments,
      verifiedEvidence: evidence.filter((e) => e.isVerifiedEvidence),
      unverifiedAssumptionsAndNotes: evidence.filter((e) => !e.isVerifiedEvidence),
      limitationsDisclosed: evidence
        .filter((e) => e.limitations?.trim())
        .map((e) => ({
          evidenceTitle: e.title,
          originType: e.originType,
          limitation: e.limitations,
        })),
      systemDecisionEvaluation: dashboard.systemDecisionEvaluation,
      decisionHistory: dashboard.decisionHistory,
      auditTrail: dashboard.recentAuditEvents,
    };
  }

  private determineNextRecommendedAction(params: {
    brief: any;
    hypotheses: HypothesisDocument[];
    experiments: ExperimentDocument[];
    verifiedEvidenceCount: number;
    decisionsCount: number;
  }) {
    if (!params.brief?.problemStatement || !params.brief?.targetAudience) {
      return {
        stepNumber: 2,
        tab: 'discovery',
        title: 'Clarify your opportunity with the AI Discovery Coach',
        description:
          'Answer 4 quick clarification questions to sharpen your target customer, problem statement, and initial hypotheses.',
      };
    }
    if (params.hypotheses.length === 0) {
      return {
        stepNumber: 3,
        tab: 'hypotheses',
        title: 'Define & prioritize your riskiest hypotheses',
        description:
          'Break your idea into testable Desirability, Feasibility, and Viability assumptions and rank them by Impact × Uncertainty.',
      };
    }
    if (params.experiments.length === 0) {
      const topRisk = params.hypotheses[0];
      return {
        stepNumber: 5,
        tab: 'experiments',
        title: 'Design your first real-world validation experiment',
        description: `Create an experiment to test your highest-risk assumption: "${topRisk.statement.slice(0, 80)}..."`,
      };
    }
    if (params.verifiedEvidenceCount === 0) {
      return {
        stepNumber: 6,
        tab: 'evidence',
        title: 'Record real-world evidence from your experiment',
        description:
          'Log participant observations, interview quotes, quantitative metrics, or cited external research in the Evidence Vault.',
      };
    }
    const untestedHighRisk = params.hypotheses.filter(
      (h) => h.riskScore >= 6 && (h.status === 'untested' || h.status === 'testing'),
    );
    if (untestedHighRisk.length > 0) {
      return {
        stepNumber: 7,
        tab: 'insights',
        title: 'Analyze evidence & update hypothesis status',
        description: `Run AI Evidence Interpretation on your ${params.verifiedEvidenceCount} verified evidence record(s) to evaluate your open high-risk assumptions.`,
      };
    }
    return {
      stepNumber: 8,
      tab: 'decision',
      title: 'Review evidence summary & record a Validation Decision',
      description:
        'Compare the system recommendation with your evidence and record whether to Proceed, Pivot, Test Further, or Stop.',
    };
  }
}
