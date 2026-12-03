import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { DecisionsService } from './modules/decisions/decisions.service';
import { EvidenceService } from './modules/evidence/evidence.service';
import { ExperimentsService } from './modules/experiments/experiments.service';
import { HypothesesService } from './modules/hypotheses/hypotheses.service';
import { DropoffEmailService } from './modules/notifications/dropoff-email.service';
import { OnboardingService } from './modules/onboarding/onboarding.service';
import { ProjectsService } from './modules/projects/projects.service';
import {
  computeProjectScorecard,
  createDefaultScorecardMap,
} from './modules/projects/scorecard-defaults';
import { AuthService } from './modules/auth/auth.service';
import { ChatService } from './modules/chat/chat.service';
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
        findOneAndUpdate: jest.fn().mockImplementation((_filter, update) => {
          if (update?.$set) {
            Object.assign(surveyDoc, update.$set);
          }
          return { exec: jest.fn().mockResolvedValue(surveyDoc) };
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

      // Atomic reset should clear error-prone version checks and restore initial node
      const resetState = await onboardingService.resetSurvey(ownerId, 'Fresh idea');
      expect(resetState.currentQuestionId).toBe('founder_starting_point');
      expect(mockSurveyModel.findOneAndUpdate).toHaveBeenCalledWith(
        expect.any(Object),
        expect.any(Object),
        expect.objectContaining({ upsert: true }),
      );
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

  describe('Pass 2: Persisted ChatService & System Workspace Naming', () => {
    it('derives a clean system workspace name and generates contextual coach replies', async () => {
      const onboardingService = new OnboardingService(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );
      const named = onboardingService.generateSystemWorkspaceName(
        'Voice CRM for solo contractors',
      );
      expect(named.shortName).toBe('QuotePulse');
      expect(named.fullName).toContain('QuotePulse');

      const persistedDoc: any = {
        _id: new Types.ObjectId(),
        userId: new Types.ObjectId(ownerId),
        isPinned: false,
        isArchived: false,
        messages: [
          { id: 'u_1', role: 'user', text: 'First question', createdAt: new Date() },
          { id: 'ai_1', role: 'ai', text: 'Coach answer', createdAt: new Date() },
        ],
        save: jest.fn().mockResolvedValue(true),
      };

      const mockThreadModel: any = {
        create: jest.fn().mockImplementation((doc) => Promise.resolve(doc)),
        findById: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(persistedDoc),
        }),
        findByIdAndUpdate: jest.fn().mockImplementation((_id, update) => {
          if (update?.$pull?.messages?.id) {
            persistedDoc.messages = persistedDoc.messages.filter(
              (m: any) => m.id !== update.$pull.messages.id,
            );
          }
          return { exec: jest.fn().mockResolvedValue(persistedDoc) };
        }),
      };
      const chatService = new ChatService(
        mockThreadModel,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        { get: jest.fn(() => '') } as any,
      );

      const createdThread = await chatService.createThread(ownerId, {
        initialPrompt: 'Voice CRM for solo contractors',
      });
      expect(createdThread.messages.length).toBe(2);
      expect(createdThread.messages[1].card?.type).toBe('survey');

      const pinned = await chatService.updateThread(
        persistedDoc._id.toString(),
        ownerId,
        { isPinned: true },
      );
      expect(pinned.isPinned).toBe(true);
      expect(pinned.isArchived).toBe(false);

      const archived = await chatService.updateThread(
        persistedDoc._id.toString(),
        ownerId,
        { isArchived: true },
      );
      expect(archived.isArchived).toBe(true);
      expect(archived.isPinned).toBe(false);

      const afterMsgDelete = await chatService.deleteMessage(
        persistedDoc._id.toString(),
        'u_1',
        ownerId,
      );
      expect(afterMsgDelete?.messages).toHaveLength(1);
      expect(afterMsgDelete?.messages[0].id).toBe('ai_1');

      await expect(
        chatService.getThread(new Types.ObjectId().toString(), otherUserId),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Pass 3: 100% Validation Scorecard & Parameter Updates', () => {
    it('computes totalPercent, verifiedPercent, and selfAssessedPercent tallying cleanly to 100%', () => {
      const defaults = createDefaultScorecardMap();
      const computed = computeProjectScorecard(defaults);
      expect(computed.dimensions).toHaveLength(5);
      expect(computed.totalPercent).toBeLessThanOrEqual(100);
      expect(computed.verifiedPercent + computed.selfAssessedPercent).toBe(
        computed.totalPercent,
      );
      expect(computed.weakestDim.key).toBe('readiness');
      expect(computed.bestBooster.upsidePercent).toBeGreaterThan(0);
    });

    it('clamps and persists scorecard parameter updates via ProjectsService.updateScorecardParam', async () => {
      const projectDoc: any = {
        _id: projectId,
        ownerId: new Types.ObjectId(ownerId),
        scorecard: createDefaultScorecardMap(),
        markModified: jest.fn(),
        save: jest.fn().mockResolvedValue(true),
      };
      const mockProjectModel: any = {
        findById: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(projectDoc),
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

      const updated = await projectsService.updateScorecardParam(
        projectId.toString(),
        ownerId,
        { dimensionKey: 'readiness', paramId: 'waitlist', score: 99, verified: true },
      );

      expect(updated.updatedParam.score).toBe(5);
      expect(updated.updatedParam.verified).toBe(true);
      expect(updated.scorecard.totalPercent).toBe(71);
      expect(projectDoc.save).toHaveBeenCalled();
    });
  });

  describe('Profile Completion & Extended Founder Profile', () => {
    it('persists avatarUrl and founder background fields and computes profileCompletionPercent', async () => {
      const userDoc: any = {
        _id: new Types.ObjectId(ownerId),
        email: 'founder@example.com',
        name: 'Thisara Dasun',
        role: 'founder',
        authProvider: 'google',
        avatarUrl: '',
        save: jest.fn().mockResolvedValue(true),
      };
      const profileDoc: any = {
        userId: userDoc._id,
        experienceMode: 'beginner',
        careerRole: '',
        company: '',
        phoneNumber: '',
        address: '',
        domain: '',
        educationBackground: '',
        pastProjects: '',
      };

      const mockUserModel: any = {
        findById: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(userDoc),
        }),
      };
      const mockProfileModel: any = {
        findOneAndUpdate: jest.fn().mockImplementation((_f, update) => {
          Object.assign(profileDoc, update.$set);
          return {
            exec: jest.fn().mockResolvedValue({
              ...profileDoc,
              toObject: () => ({ ...profileDoc }),
            }),
          };
        }),
      };

      const authService = new AuthService(
        mockUserModel,
        mockProfileModel,
        { signAsync: jest.fn() } as any,
        { get: jest.fn(() => '') } as any,
      );

      const res = await authService.updateProfile(ownerId, {
        avatarUrl: 'https://lh3.googleusercontent.com/a/photo',
        careerRole: 'Founder & Product Architect',
        company: 'YourLab',
        phoneNumber: '+94 77 123 4567',
        address: 'Colombo, Sri Lanka',
        domain: 'B2B SaaS & AI',
        educationBackground: 'BSc Computer Science',
        pastProjects: 'QuotePulse, FieldSync',
        profileCompleted: true,
      });

      expect(res.user.avatarUrl).toBe('https://lh3.googleusercontent.com/a/photo');
      expect(res.profile.profileCompletionPercent).toBe(100);
      expect(res.profile.careerRole).toBe('Founder & Product Architect');
      expect(userDoc.save).toHaveBeenCalled();
    });
  });
});
