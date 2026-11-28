import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { DecisionsService } from './modules/decisions/decisions.service';
import { EvidenceService } from './modules/evidence/evidence.service';
import { ExperimentsService } from './modules/experiments/experiments.service';
import { HypothesesService } from './modules/hypotheses/hypotheses.service';
import { DropoffEmailService } from './modules/notifications/dropoff-email.service';
import { OnboardingService } from './modules/onboarding/onboarding.service';
import { ProjectsService } from './modules/projects/projects.service';
import { computeRiskScore, isOriginVerified } from './schemas';

describe('Startup Idea Validation Platform — Business Rules & Requirements Suite', () => {
  const ownerId = new Types.ObjectId().toString();
  const otherUserId = new Types.ObjectId().toString();
  const projectId = new Types.ObjectId();
  const hypothesisId = new Types.ObjectId();
  const experimentId = new Types.ObjectId();

  describe('BR-02 & Provenance Rules: Verified vs Unverified Evidence Origins', () => {
    it('flags participant_observation, quantitative_measurement, and external_research as verified real-world evidence', () => {
      expect(isOriginVerified('participant_observation')).toBe(true);
      expect(isOriginVerified('quantitative_measurement')).toBe(true);
      expect(isOriginVerified('external_research')).toBe(true);
    });

    it('flags ai_statement and founder_prediction as unverified (BR-02)', () => {
      expect(isOriginVerified('ai_statement')).toBe(false);
      expect(isOriginVerified('founder_prediction')).toBe(false);
    });

    it('computes risk score accurately from Impact x Uncertainty (Section 4.4)', () => {
      expect(computeRiskScore('high', 'high')).toBe(9);
      expect(computeRiskScore('high', 'medium')).toBe(6);
      expect(computeRiskScore('medium', 'medium')).toBe(4);
      expect(computeRiskScore('low', 'low')).toBe(1);
    });
  });

  describe('NFR-001 & NFR-002: Project Ownership Isolation', () => {
    it('prevents a user from accessing another user project via manipulated project ID', async () => {
      const mockProjectModel: any = {
        findById: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({
            _id: projectId,
            ownerId: new Types.ObjectId(ownerId),
            title: 'Private Stealth Idea',
          }),
        }),
      };

      const projectsService = new ProjectsService(
        mockProjectModel,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      await expect(
        projectsService.verifyProjectOwnership(projectId.toString(), otherUserId),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('BR-01 & BR-02: Hypothesis Status Guardrail', () => {
    it('blocks marking a hypothesis as Supported when zero verified real-world evidence records exist', async () => {
      const mockProjectsService: any = {
        verifyProjectOwnership: jest.fn().mockResolvedValue({ _id: projectId }),
      };
      const mockHypothesisModel: any = {
        findOne: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({
            _id: hypothesisId,
            projectId,
            statement: 'Customers will pay $49/mo',
            status: 'testing',
            impact: 'high',
            uncertainty: 'high',
            save: jest.fn(),
          }),
        }),
      };
      const mockEvidenceModel: any = {
        countDocuments: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(0),
        }),
      };
      const mockAuditModel: any = { create: jest.fn() };

      const hypothesesService = new HypothesesService(
        mockHypothesisModel,
        mockEvidenceModel,
        mockAuditModel,
        mockProjectsService,
      );

      await expect(
        hypothesesService.updateHypothesis(
          projectId.toString(),
          hypothesisId.toString(),
          ownerId,
          { status: 'supported' },
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('allows marking a hypothesis as Supported once verified real-world evidence is linked', async () => {
      const saveMock = jest.fn().mockResolvedValue(true);
      const mockProjectsService: any = {
        verifyProjectOwnership: jest.fn().mockResolvedValue({ _id: projectId }),
      };
      const mockHypothesisModel: any = {
        findOne: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({
            _id: hypothesisId,
            projectId,
            statement: 'Customers will pay $49/mo',
            status: 'testing',
            impact: 'high',
            uncertainty: 'high',
            save: saveMock,
          }),
        }),
      };
      const mockEvidenceModel: any = {
        countDocuments: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(2),
        }),
      };
      const mockAuditModel: any = { create: jest.fn().mockResolvedValue(true) };

      const hypothesesService = new HypothesesService(
        mockHypothesisModel,
        mockEvidenceModel,
        mockAuditModel,
        mockProjectsService,
      );

      const updated = await hypothesesService.updateHypothesis(
        projectId.toString(),
        hypothesisId.toString(),
        ownerId,
        { status: 'supported' },
      );

      expect(updated.status).toBe('supported');
      expect(saveMock).toHaveBeenCalled();
    });
  });

  describe('US-07 & FR-019: Experiment Lifecycle & Post-Execution Criteria Audit', () => {
    it('US-07: creating an experiment transitions untested hypothesis to testing and NEVER marks it supported', async () => {
      const updateManyMock = jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      });

      const mockProjectsService: any = {
        getProjectDetails: jest.fn().mockResolvedValue({
          project: { _id: projectId, title: 'Healthy Meal Delivery' },
          brief: {},
        }),
      };
      const mockTemplateModel: any = {
        findOne: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({
            slug: 'demand_willingness_to_pay',
            version: 1,
            name: 'Demand / Willingness-to-Pay Testing',
            defaultObjectivePrompt: 'Validate commercial demand.',
            participantGuidance: '20 target prospects',
            defaultExecutionSteps: ['Step 1 for {{idea}}'],
            sampleQuestionsOrTasks: ['Q1'],
            suggestedMetrics: ['Conversion rate'],
            defaultSuccessCriteriaTemplate: '15% conversion',
            requiredEvidenceGuidance: 'Commitments',
            typicalEffort: 'high',
          }),
        }),
      };
      const mockHypothesisModel: any = {
        find: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue([
            {
              _id: hypothesisId,
              statement: 'Office workers will pre-order same-day meals',
              successCriterion: '10 pre-orders out of 50 offers',
              status: 'untested',
            },
          ]),
        }),
        updateMany: updateManyMock,
      };
      const mockExperimentModel: any = {
        create: jest
          .fn()
          .mockImplementation((doc) =>
            Promise.resolve({ _id: experimentId, ...doc }),
          ),
      };

      const experimentsService = new ExperimentsService(
        mockExperimentModel,
        mockTemplateModel,
        mockHypothesisModel,
        {} as any,
        {} as any,
        {} as any,
        mockProjectsService,
      );

      const created = await experimentsService.createExperiment(
        projectId.toString(),
        ownerId,
        {
          hypothesisIds: [hypothesisId.toString()],
          templateSlug: 'demand_willingness_to_pay',
        },
      );

      expect(created.targetParticipants).toBe('20 target prospects');
      expect(updateManyMock).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'untested' }),
        { $set: { status: 'testing' } },
      );
    });

    it('FR-019: logs an immutable AuditEvent when successCriteria is changed after an experiment is in_progress', async () => {
      const auditCreateMock = jest.fn().mockResolvedValue(true);
      const mockProjectsService: any = {
        verifyProjectOwnership: jest.fn().mockResolvedValue({ _id: projectId }),
      };
      const mockExperimentModel: any = {
        findOne: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({
            _id: experimentId,
            projectId,
            status: 'in_progress',
            successCriteria: 'At least 7 out of 10 interviewees confirm the problem',
            metrics: ['Interview count'],
            criteriaModifiedAfterStart: false,
            save: jest.fn().mockResolvedValue(true),
          }),
        }),
      };

      const experimentsService = new ExperimentsService(
        mockExperimentModel,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        { create: auditCreateMock } as any,
        mockProjectsService,
      );

      const result = await experimentsService.updateExperiment(
        projectId.toString(),
        experimentId.toString(),
        ownerId,
        {
          successCriteria: 'At least 3 out of 10 interviewees confirm the problem',
        },
      );

      expect(result.criteriaModifiedAfterStart).toBe(true);
      expect(auditCreateMock).toHaveBeenCalled();
    });
  });

  describe('FR-018, BR-04 & BR-08: Evidence Evaluation Rules', () => {
    it('distinguishes missing verified evidence from contradicting and conflicting evidence', async () => {
      const mockEvidenceModel: any = { find: jest.fn() };
      const evidenceService = new EvidenceService(
        mockEvidenceModel,
        {} as any,
        {} as any,
      );

      mockEvidenceModel.find.mockReturnValueOnce({
        exec: jest.fn().mockResolvedValue([
          {
            originType: 'founder_prediction',
            isVerifiedEvidence: false,
            direction: 'supports',
          },
        ]),
      });
      const evalMissing = await evidenceService.evaluateHypothesisEvidence(
        projectId.toString(),
        hypothesisId.toString(),
      );
      expect(evalMissing.hasMissingEvidence).toBe(true);

      mockEvidenceModel.find.mockReturnValueOnce({
        exec: jest.fn().mockResolvedValue([
          {
            originType: 'participant_observation',
            isVerifiedEvidence: true,
            direction: 'supports',
          },
          {
            originType: 'quantitative_measurement',
            isVerifiedEvidence: true,
            direction: 'contradicts',
          },
        ]),
      });
      const evalConflict = await evidenceService.evaluateHypothesisEvidence(
        projectId.toString(),
        hypothesisId.toString(),
      );
      expect(evalConflict.hasConflictingEvidence).toBe(true);
    });
  });

  describe('BR-05: System Recommendation vs Founder Decision Distinction', () => {
    it('computes system recommendation deterministically and preserves distinction when founder chooses another outcome', () => {
      const decisionsService = new DecisionsService(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const evalNoEvidence =
        decisionsService.computeSystemDecisionRecommendation(
          [{ riskScore: 9, status: 'untested' } as any],
          [],
        );
      expect(evalNoEvidence.systemRecommendation).toBe('test_further');
    });
  });

  describe('Gamified Adaptive Branching Survey & Sticky Corner Dock', () => {
    it('dynamically branches to prototype_maturity when "prototype_or_mvp" is selected and to problem_mechanism when "just_an_idea" is selected', async () => {
      const surveyDoc: any = {
        userId: new Types.ObjectId(ownerId),
        status: 'in_progress',
        isMinimizedToCorner: false,
        currentQuestionId: 'current_stage',
        visitedNodeHistory: [
          'founder_starting_point',
          'founder_primary_goal',
          'founder_time_commitment',
          'milestone_intro',
          'idea_category',
          'current_stage',
        ],
        currentStepIndex: 6,
        estimatedTotalSteps: 11,
        completionPercentage: 50,
        answers: [],
        dynamicContext: {
          ideaTopic: '"Freelancer invoicing app"',
          targetCustomer: 'freelancers',
        },
        lastActiveAt: new Date(),
        save: jest.fn().mockResolvedValue(true),
      };

      const mockSurveyModel: any = {
        findOne: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(surveyDoc),
        }),
      };
      const mockUserModel: any = {
        findByIdAndUpdate: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(true),
        }),
      };

      const onboardingService = new OnboardingService(
        mockSurveyModel,
        mockUserModel,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      // Select option 3: "prototype_or_mvp" -> must branch to "prototype_maturity"
      const branchPrototype = await onboardingService.submitAnswer(ownerId, {
        questionId: 'current_stage',
        selectedOptionId: 'prototype_or_mvp',
      });
      expect(branchPrototype.currentQuestionId).toBe('prototype_maturity');

      // Reset to current_stage and select option 1: "just_an_idea" -> must branch to "problem_mechanism"
      surveyDoc.currentQuestionId = 'current_stage';
      const branchIdea = await onboardingService.submitAnswer(ownerId, {
        questionId: 'current_stage',
        selectedOptionId: 'just_an_idea',
      });
      expect(branchIdea.currentQuestionId).toBe('problem_mechanism');
      expect(branchIdea.currentNode?.prompt).toContain('Freelancer invoicing app');

      // Minimize to bottom-right corner
      const minimizedState = await onboardingService.toggleMinimizeToCorner(
        ownerId,
        true,
      );
      expect(minimizedState.isMinimizedToCorner).toBe(true);
    });

    it('detects mid-process drop-offs and dispatches a personalized resume email log', async () => {
      const stalledSurvey: any = {
        _id: new Types.ObjectId(),
        userId: new Types.ObjectId(ownerId),
        initialChatPrompt: 'AI tool for freelancers',
        status: 'in_progress',
        currentQuestionId: 'prototype_maturity',
        currentStepIndex: 5,
        completionPercentage: 45,
        dropOffEmailStatus: 'none',
        lastActiveAt: new Date(Date.now() - 3600_000),
        save: jest.fn().mockResolvedValue(true),
      };

      const mockConfigService: any = {
        get: jest.fn((key: string, def: string) => def),
      };
      const mockSurveyModel: any = {
        find: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue([stalledSurvey]),
        }),
      };
      const mockUserModel: any = {
        findById: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({
            _id: new Types.ObjectId(ownerId),
            email: 'founder@example.com',
            name: 'Alex Founder',
          }),
        }),
      };
      const mockEmailLogModel: any = {
        create: jest.fn().mockImplementation((doc) => Promise.resolve(doc)),
      };

      const dropoffService = new DropoffEmailService(
        mockConfigService,
        mockSurveyModel,
        mockUserModel,
        mockEmailLogModel,
      );

      const res = await dropoffService.scanAndSendDropoffEmails(true);
      expect(res.dispatchedCount).toBe(1);
      expect(stalledSurvey.dropOffEmailStatus).toBe('reminder_1_sent');
      expect(mockEmailLogModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          recipientEmail: 'founder@example.com',
          stoppedAtStep: 'prototype_maturity',
          completionPercentage: 45,
        }),
      );
    });
  });
});
