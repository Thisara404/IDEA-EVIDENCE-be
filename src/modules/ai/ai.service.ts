import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  AIInteraction,
  AIInteractionDocument,
  AITaskType,
  EvidenceDocument,
  ExperimentTemplateDocument,
  HypothesisDimension,
  HypothesisDocument,
  IdeaBriefDocument,
  IdeaProjectDocument,
  RiskLevel,
} from '../../schemas';

export interface ClarificationQuestionSuggestion {
  question: string;
  focusArea: string;
  whyItMatters: string;
  beginnerTip: string;
}

export interface SynthesizedBriefAndHypotheses {
  briefDraft: {
    problemStatement: string;
    targetAudience: string;
    targetMarket: string;
    valueProposition: string;
    existingAlternatives: string;
    revenueHypothesis: string;
    keyConstraints: string;
  };
  suggestedHypotheses: Array<{
    statement: string;
    dimension: HypothesisDimension;
    impact: RiskLevel;
    uncertainty: RiskLevel;
    recommendedTestMethod: string;
    successCriterion: string;
  }>;
  coachNote: string;
}

export interface DraftedExperimentPlan {
  title: string;
  objective: string;
  targetParticipants: string;
  executionSteps: string[];
  interviewOrTaskPrompts: string[];
  metrics: string[];
  successCriteria: string;
  requiredEvidence: string;
  effortLevel: 'low' | 'medium' | 'high';
}

export interface EvidenceAnalysisOutput {
  verifiedObservations: string[];
  aiInterpretations: string[];
  conflictingFindings: string[];
  remainingUncertainties: string[];
  recommendedOutcome: 'supported' | 'contradicted' | 'inconclusive';
  rationale: string;
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly apiKey: string;
  private readonly modelName: string;

  constructor(
    private readonly configService: ConfigService,
    @InjectModel(AIInteraction.name)
    private readonly aiInteractionModel: Model<AIInteractionDocument>,
  ) {
    this.apiKey = this.configService.get<string>('GEMINI_API_KEY', '').trim();
    this.modelName = this.configService.get<string>('GEMINI_MODEL', 'gemini-2.5-flash');
  }

  async generateClarificationQuestions(
    project: IdeaProjectDocument,
    brief: IdeaBriefDocument,
    userId: string,
  ): Promise<{ questions: ClarificationQuestionSuggestion[]; provider: string }> {
    const startTime = Date.now();
    const prompt = `You are a startup validation coach (Strategyzer & Y Combinator methodology).
Do NOT validate or praise the idea. Identify missing information and ask 4 specific, non-leading clarification questions.
Idea Title: ${project.title}
Business Category: ${project.category}
Current Stage: ${project.stage}
Raw Description: ${brief.rawDescription}
Problem Statement: ${brief.problemStatement || 'Not specified'}
Target Audience: ${brief.targetAudience || 'Not specified'}
Existing Alternatives: ${brief.existingAlternatives || 'Not specified'}
Revenue Hypothesis: ${brief.revenueHypothesis || 'Not specified'}

Return a JSON object with a "questions" array of 4 items, each having:
"question" (string), "focusArea" (string: Customer, Problem, Alternatives, Viability, or Feasibility), "whyItMatters" (string), and "beginnerTip" (string).`;

    const parsed = await this.invokeJsonOrFallback<{
      questions: ClarificationQuestionSuggestion[];
    }>(prompt, () => ({
      questions: [
        {
          question: `Who specifically experiences the most acute frustration that "${project.title}" addresses, and what triggers them to look for a solution right now?`,
          focusArea: 'Customer & Problem',
          whyItMatters:
            'Broad audiences ("everyone") rarely convert early; identifying an urgent trigger helps you find real people to interview first.',
          beginnerTip:
            'Think of a specific person or role (e.g., "independent café owners working 60+ hours/week") rather than an entire demographic.',
        },
        {
          question:
            'How are these people solving or working around this problem today, and what does that current workaround cost them in time, money, or stress?',
          focusArea: 'Existing Alternatives',
          whyItMatters:
            'Your real competition is often spreadsheets, manual habits, or doing nothing—not just direct software or product competitors.',
          beginnerTip:
            'If people are not currently trying to solve the problem at all, the problem might not be painful enough yet.',
        },
        {
          question: `For a ${project.category.replace('_', ' ')} business, what is the biggest operational, technical, or supply constraint that could prevent you from delivering value within 30 days?`,
          focusArea: 'Feasibility & Constraints',
          whyItMatters:
            'Early feasibility bottlenecks (suppliers, regulation, delivery logistics, API limits) should be surfaced before building.',
          beginnerTip:
            'List the hardest part of delivering the service or product manually to your first 5 customers.',
        },
        {
          question:
            'Who pays, how much do you expect them to pay, and what concrete action would prove they are willing to pay before you build the full product?',
          focusArea: 'Viability & Demand',
          whyItMatters:
            'Compliments in interviews do not equal revenue; testing willingness to pay early prevents building something people only like for free.',
          beginnerTip:
            'Consider a simple pre-order, deposit, letter of intent, or paid pilot price.',
        },
      ],
    }));

    const provider = parsed.fallbackUsed ? 'deterministic_fallback' : 'gemini';
    await this.recordInteraction(
      project._id,
      userId,
      'discovery_questions',
      provider,
      Date.now() - startTime,
      parsed.fallbackUsed,
      { questionCount: parsed.data.questions.length },
    );

    return { questions: parsed.data.questions, provider };
  }

  async synthesizeBriefAndHypotheses(
    project: IdeaProjectDocument,
    brief: IdeaBriefDocument,
    qaPairs: Array<{ question: string; answer: string }>,
    userId: string,
  ): Promise<SynthesizedBriefAndHypotheses & { provider: string }> {
    const startTime = Date.now();
    const qaText = qaPairs
      .map((qa, idx) => `Q${idx + 1}: ${qa.question}\nA${idx + 1}: ${qa.answer || '(No answer provided)'}`)
      .join('\n\n');

    const prompt = `You are an evidence-based startup validation coach.
Synthesize the founder's idea description and Q&A answers into:
1) An editable structured IdeaBrief draft.
2) 4 testable hypotheses across Desirability, Feasibility, and Viability.
IMPORTANT BUSINESS RULE (BR-01): Never declare the idea validated. Frame everything as testable assumptions requiring real-world evidence.

Project: ${project.title} (${project.category}, stage: ${project.stage})
Raw Description: ${brief.rawDescription}
Clarification Q&A:
${qaText}

Return JSON with shape:
{
  "briefDraft": {
    "problemStatement": string,
    "targetAudience": string,
    "targetMarket": string,
    "valueProposition": string,
    "existingAlternatives": string,
    "revenueHypothesis": string,
    "keyConstraints": string
  },
  "suggestedHypotheses": [
    {
      "statement": string,
      "dimension": "desirability" | "feasibility" | "viability",
      "impact": "low" | "medium" | "high",
      "uncertainty": "low" | "medium" | "high",
      "recommendedTestMethod": string,
      "successCriterion": string
    }
  ],
  "coachNote": string
}`;

    const answerSummary = qaPairs
      .filter((q) => q.answer?.trim())
      .map((q) => q.answer.trim())
      .join(' ');

    const parsed = await this.invokeJsonOrFallback<SynthesizedBriefAndHypotheses>(
      prompt,
      () => ({
        briefDraft: {
          problemStatement:
            brief.problemStatement ||
            qaPairs[0]?.answer?.trim() ||
            `Target customers struggle with inefficiencies around ${project.title} and lack a reliable solution.`,
          targetAudience:
            brief.targetAudience ||
            qaPairs[0]?.answer?.trim() ||
            `Early-adopter customers seeking a better ${project.category.replace('_', ' ')} solution for ${project.title}.`,
          targetMarket:
            brief.targetMarket ||
            `Initial local or niche beachhead market for ${project.title} (${project.category}).`,
          valueProposition:
            brief.valueProposition ||
            `${project.title} helps target customers resolve their core problem faster and more reliably than current workarounds.`,
          existingAlternatives:
            brief.existingAlternatives ||
            qaPairs[1]?.answer?.trim() ||
            'Manual workflows, spreadsheets, general-purpose tools, or cobbled-together local providers.',
          revenueHypothesis:
            brief.revenueHypothesis ||
            qaPairs[3]?.answer?.trim() ||
            'Customers will pay a recurring or per-transaction price that covers delivery costs with sustainable margins.',
          keyConstraints:
            brief.keyConstraints ||
            qaPairs[2]?.answer?.trim() ||
            'Customer acquisition trust, initial operational fulfillment, and time-to-first-value.',
        },
        suggestedHypotheses: [
          {
            statement: `Target customers experience the problem addressed by "${project.title}" frequently enough that they actively seek a replacement for their current workaround.`,
            dimension: 'desirability',
            impact: 'high',
            uncertainty: 'high',
            recommendedTestMethod: 'Customer discovery interviews (10-12 target participants)',
            successCriterion:
              'At least 7 out of 10 interviewed participants describe taking concrete action or spending money in the past 30 days to deal with this problem.',
          },
          {
            statement: `Target customers prefer our proposed value proposition over their existing alternatives when shown a concrete offer.`,
            dimension: 'desirability',
            impact: 'high',
            uncertainty: 'medium',
            recommendedTestMethod: 'Concept or prototype walkthrough test',
            successCriterion:
              'At least 60% of participants complete the prototype walkthrough and ask how soon they can use it in their real workflow.',
          },
          {
            statement: `Customers will commit real money or a binding pre-order at our target price point (${qaPairs[3]?.answer?.slice(0, 60) || 'target pricing'}).`,
            dimension: 'viability',
            impact: 'high',
            uncertainty: 'high',
            recommendedTestMethod: 'Demand / willingness-to-pay offer test',
            successCriterion:
              'At least 15% of qualified prospects presented with a clear offer commit to a paid pilot, deposit, or signed letter of intent.',
          },
          {
            statement: `We can deliver the core ${project.category.replace('_', ' ')} experience consistently within our key operational constraints (${ answerSummary.slice(0, 50) || 'time and cost budget'}).`,
            dimension: 'feasibility',
            impact: 'medium',
            uncertainty: 'high',
            recommendedTestMethod: 'Manual concierge or technical feasibility prototype',
            successCriterion:
              'Successfully fulfill 5 real customer requests end-to-end with unit delivery cost and turnaround time within target thresholds.',
          },
        ],
        coachNote:
          'These outputs are draft assumptions, not proof of market demand (BR-01). Review and edit the brief and hypotheses before saving, then test your highest-risk desirability and viability assumptions in the real world.',
      }),
    );

    const provider = parsed.fallbackUsed ? 'deterministic_fallback' : 'gemini';
    await this.recordInteraction(
      project._id,
      userId,
      'brief_synthesis',
      provider,
      Date.now() - startTime,
      parsed.fallbackUsed,
      { hypothesesGenerated: parsed.data.suggestedHypotheses?.length || 0 },
    );

    return { ...parsed.data, provider };
  }

  async draftExperimentFromTemplate(
    project: IdeaProjectDocument,
    brief: IdeaBriefDocument,
    hypothesis: HypothesisDocument,
    template: ExperimentTemplateDocument,
    userId: string,
  ): Promise<DraftedExperimentPlan & { provider: string }> {
    const startTime = Date.now();
    const prompt = `You are a startup validation experiment designer.
Design a practical external validation experiment for the founder to execute in the real world.
Project: ${project.title} (${project.category})
Idea Summary: ${brief.rawDescription}
Hypothesis to Test (${hypothesis.dimension.toUpperCase()}): "${hypothesis.statement}"
Experiment Template: ${template.name} (${template.description})

Ensure interview questions or tasks are strictly non-leading (Mom Test compliant—ask about past behavior, not "Would you buy this?").
Return JSON:
{
  "title": string,
  "objective": string,
  "targetParticipants": string,
  "executionSteps": string[],
  "interviewOrTaskPrompts": string[],
  "metrics": string[],
  "successCriteria": string,
  "requiredEvidence": string,
  "effortLevel": "low" | "medium" | "high"
}`;

    const parsed = await this.invokeJsonOrFallback<DraftedExperimentPlan>(prompt, () => ({
      title: `${template.name}: Testing "${hypothesis.statement.slice(0, 55)}${hypothesis.statement.length > 55 ? '...' : ''}"`,
      objective: `Collect real-world ${hypothesis.dimension} evidence to evaluate whether: "${hypothesis.statement}"`,
      targetParticipants: `${template.participantGuidance} Specifically targeting: ${brief.targetAudience || '10-12 prospective customers matching the core segment'}.`,
      executionSteps: template.defaultExecutionSteps.map((step) =>
        step.replace('{{idea}}', project.title),
      ),
      interviewOrTaskPrompts: template.sampleQuestionsOrTasks,
      metrics: template.suggestedMetrics,
      successCriteria:
        hypothesis.successCriterion || template.defaultSuccessCriteriaTemplate,
      requiredEvidence: template.requiredEvidenceGuidance,
      effortLevel: template.typicalEffort,
    }));

    const provider = parsed.fallbackUsed ? 'deterministic_fallback' : 'gemini';
    await this.recordInteraction(
      project._id,
      userId,
      'experiment_draft',
      provider,
      Date.now() - startTime,
      parsed.fallbackUsed,
      { templateSlug: template.slug, hypothesisId: hypothesis._id.toString() },
    );

    return { ...parsed.data, provider };
  }

  async analyzeEvidenceForHypothesis(
    project: IdeaProjectDocument,
    hypothesis: HypothesisDocument,
    evidenceList: EvidenceDocument[],
    userId: string,
  ): Promise<EvidenceAnalysisOutput & { provider: string }> {
    const startTime = Date.now();
    const verifiedEvidence = evidenceList.filter((e) => e.isVerifiedEvidence);
    const unverifiedEvidence = evidenceList.filter((e) => !e.isVerifiedEvidence);

    const evidenceText = evidenceList
      .map(
        (e, i) =>
          `[${i + 1}] Title: ${e.title} | Origin: ${e.originType} (Verified=${e.isVerifiedEvidence}) | Direction: ${e.direction} | Participants: ${e.participantCount}\nFindings: ${e.findings}\nLimitations: ${e.limitations || 'None noted'}`,
      )
      .join('\n\n');

    const prompt = `You are an objective startup evidence analyst enforcing strict validation business rules:
- BR-01: Never consider an idea validated without real verified evidence.
- BR-02: AI statements and founder predictions are NOT verified evidence and cannot validate a hypothesis.
- BR-03: Strictly distinguish direct observations from AI interpretations and remaining uncertainties.

Project: ${project.title}
Hypothesis (${hypothesis.dimension}): "${hypothesis.statement}"
Predetermined Success Criterion: "${hypothesis.successCriterion || 'Not specified'}"
Recorded Evidence (${verifiedEvidence.length} verified, ${unverifiedEvidence.length} unverified):
${evidenceText || 'No evidence recorded yet.'}

Return JSON:
{
  "verifiedObservations": string[],
  "aiInterpretations": string[],
  "conflictingFindings": string[],
  "remainingUncertainties": string[],
  "recommendedOutcome": "supported" | "contradicted" | "inconclusive",
  "rationale": string
}`;

    const parsed = await this.invokeJsonOrFallback<EvidenceAnalysisOutput>(prompt, () => {
      if (verifiedEvidence.length === 0) {
        return {
          verifiedObservations: [
            'Zero verified real-world evidence records have been logged for this hypothesis so far.',
          ],
          aiInterpretations: [
            unverifiedEvidence.length > 0
              ? `Interpretation: Only unverified predictions or AI statements (${unverifiedEvidence.length}) exist. Under Business Rule BR-02, these cannot validate the hypothesis.`
              : 'Interpretation: This assumption remains untested in the real world.',
          ],
          conflictingFindings: [],
          remainingUncertainties: [
            `Real-world participant observations, quantitative measurements, or cited external research are still required to test: "${hypothesis.statement}".`,
          ],
          recommendedOutcome: 'inconclusive',
          rationale:
            'Insufficient verified evidence (BR-01, BR-02, BR-08). Conduct an experiment and record real participant or quantitative evidence before deciding.',
        };
      }

      const supporting = verifiedEvidence.filter((e) => e.direction === 'supports');
      const contradicting = verifiedEvidence.filter((e) => e.direction === 'contradicts');
      const totalParticipants = verifiedEvidence.reduce(
        (sum, e) => sum + (e.participantCount || 0),
        0,
      );

      const observations = verifiedEvidence.map(
        (e) =>
          `[${e.originType.replace(/_/g, ' ')}] "${e.title}": ${e.findings} (${e.participantCount || 1} participant(s)/source, direction: ${e.direction})`,
      );

      const conflicts: string[] = [];
      let recommendedOutcome: 'supported' | 'contradicted' | 'inconclusive' = 'inconclusive';
      let rationale = '';

      if (supporting.length > 0 && contradicting.length > 0) {
        conflicts.push(
          `Found ${supporting.length} supporting and ${contradicting.length} contradicting verified evidence record(s) (BR-04).`,
        );
        recommendedOutcome = 'inconclusive';
        rationale =
          'Evidence contains conflicting real-world signals across records. Segment the participants to understand why outcomes diverged before marking Supported.';
      } else if (contradicting.length > 0 && supporting.length === 0) {
        recommendedOutcome = 'contradicted';
        rationale = `${contradicting.length} verified evidence record(s) across ${totalParticipants} participant(s)/sources directly contradict the hypothesis.`;
      } else if (supporting.length > 0) {
        recommendedOutcome = 'supported';
        rationale = `${supporting.length} verified evidence record(s) across ${totalParticipants} participant(s)/sources support the hypothesis with zero contradicting verified records.`;
      } else {
        recommendedOutcome = 'inconclusive';
        rationale = 'Recorded verified evidence is neutral and does not conclusively meet the success criterion.';
      }

      const limitations = verifiedEvidence
        .filter((e) => e.limitations?.trim())
        .map((e) => `Reported limitation on "${e.title}": ${e.limitations}`);

      return {
        verifiedObservations: observations,
        aiInterpretations: [
          `Interpretation (based on ${verifiedEvidence.length} verified record(s)): ${rationale}`,
          unverifiedEvidence.length > 0
            ? `Note: ${unverifiedEvidence.length} unverified prediction/AI record(s) were excluded from evidence scoring per BR-02.`
            : 'All evaluated records carry verified real-world provenance.',
        ],
        conflictingFindings: conflicts,
        remainingUncertainties:
          limitations.length > 0
            ? limitations
            : [
                totalParticipants < 8
                  ? `Sample size is currently ${totalParticipants} participant(s); consider broadening sample diversity to reduce selection bias.`
                  : 'Verify whether stated behavior holds under real pricing or time commitment.',
              ],
        recommendedOutcome,
        rationale,
      };
    });

    // Hard guardrail: even if LLM returned 'supported' when verifiedEvidence.length === 0, override per BR-01 & BR-02
    if (verifiedEvidence.length === 0 && parsed.data.recommendedOutcome === 'supported') {
      parsed.data.recommendedOutcome = 'inconclusive';
      parsed.data.rationale =
        'Overridden by BR-01/BR-02 guardrail: Cannot recommend Supported with zero verified real-world evidence records.';
    }

    const provider = parsed.fallbackUsed ? 'deterministic_fallback' : 'gemini';
    await this.recordInteraction(
      project._id,
      userId,
      'evidence_analysis',
      provider,
      Date.now() - startTime,
      parsed.fallbackUsed,
      {
        hypothesisId: hypothesis._id.toString(),
        verifiedCount: verifiedEvidence.length,
        recommendedOutcome: parsed.data.recommendedOutcome,
      },
    );

    return { ...parsed.data, provider };
  }

  private async invokeJsonOrFallback<T>(
    prompt: string,
    fallbackFn: () => T,
  ): Promise<{ data: T; fallbackUsed: boolean }> {
    if (!this.apiKey) {
      return { data: fallbackFn(), fallbackUsed: true };
    }
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${this.modelName}:generateContent?key=${this.apiKey}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.3,
          },
        }),
      });
      if (!res.ok) {
        return { data: fallbackFn(), fallbackUsed: true };
      }
      const payload: any = await res.json();
      const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!text) {
        return { data: fallbackFn(), fallbackUsed: true };
      }
      const parsed = JSON.parse(text) as T;
      return { data: parsed, fallbackUsed: false };
    } catch (err) {
      this.logger.warn(`Gemini call failed or timed out, using deterministic fallback: ${err}`);
      return { data: fallbackFn(), fallbackUsed: true };
    }
  }

  private async recordInteraction(
    projectId: Types.ObjectId,
    userId: string,
    taskType: AITaskType,
    provider: 'gemini' | 'deterministic_fallback',
    latencyMs: number,
    fallbackUsed: boolean,
    structuredOutputSummary: Record<string, any>,
  ) {
    try {
      await this.aiInteractionModel.create({
        projectId,
        userId: new Types.ObjectId(userId),
        taskType,
        provider,
        modelName: provider === 'gemini' ? this.modelName : 'rule-coach-v1',
        latencyMs,
        fallbackUsed,
        structuredOutputSummary,
      });
    } catch {
      // Non-blocking telemetry
    }
  }
}
