import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import * as bcrypt from 'bcryptjs';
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
  getClarityVerdict,
} from './modules/projects/scorecard-defaults';
import { AuthService, validateGoogleIdTokenClaims } from './modules/auth/auth.service';
import { NotificationsController } from './modules/notifications/notifications.controller';
import { ChatService } from './modules/chat/chat.service';
import {
  buildHistoryContents,
  CoachAgentService,
  MAX_TOOL_STEPS,
  sanitizeCoachText,
} from './modules/chat/agent/coach-agent.service';
import {
  CoachToolContext,
  CoachToolsService,
  MAX_PROPOSALS_PER_TURN,
} from './modules/chat/agent/coach-tools.service';
import { AdminGuard } from './common/admin.guard';
import { buildCoachSystemPrompt } from './modules/chat/agent/coach-prompt';
import { CLARITY_PARAM_IDS, mergeIdeaFacts } from './modules/chat/agent/idea-story';
import { SCORECARD_DEFINITIONS } from './modules/projects/scorecard-defaults';
import { MethodologyService } from './modules/methodology/methodology.service';
import { rankBenchmarksForIdea } from './modules/methodology/benchmark-matcher';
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
        create: jest.fn().mockImplementation((doc) =>
          Promise.resolve({
            ...doc,
            _id: new Types.ObjectId(),
            save: jest.fn().mockResolvedValue(true),
          }),
        ),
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
      // No project is owned by this founder, so any explicit workspace attach must be refused.
      const mockProjectModel: any = {
        findOne: jest.fn().mockReturnValue({
          select: () => ({ exec: jest.fn().mockResolvedValue(null) }),
        }),
      };
      const chatService = new ChatService(
        mockThreadModel,
        mockProjectModel,
        {} as any,
        {} as any,
        {} as any,
        { create: jest.fn().mockResolvedValue(true) } as any,
        { isAvailable: false } as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const createdThread = await chatService.createThread(ownerId, {
        initialPrompt: 'Voice CRM for solo contractors',
      });
      expect(createdThread.messages.length).toBe(2);
      expect(createdThread.messages[1].cards?.[0]?.type).toBe('survey');
      expect(createdThread.messages[1].provider).toBe('deterministic_fallback');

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

      // Attaching a workspace the founder does not own fails loudly; null detaches.
      await expect(
        chatService.updateThread(persistedDoc._id.toString(), ownerId, {
          mentionProjectId: new Types.ObjectId().toString(),
        }),
      ).rejects.toThrow('Workspace not found');
      persistedDoc.mentionProjectId = new Types.ObjectId();
      const detached = await chatService.updateThread(persistedDoc._id.toString(), ownerId, {
        mentionProjectId: null,
      });
      expect(detached.mentionProjectId).toBeUndefined();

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

  describe('Coach Agent: Gemini tool loop, guardrails & approval cards', () => {
    const usage = { promptTokens: 1, outputTokens: 1, totalTokens: 2 };

    const makeToolsService = (overrides: Record<string, any> = {}) => {
      const projectsService: any = overrides.projectsService || {
        verifyProjectOwnership: jest.fn().mockResolvedValue({ _id: projectId, scorecard: {} }),
        listProjects: jest.fn().mockResolvedValue([]),
      };
      const hypothesesService: any = overrides.hypothesesService || {
        listHypotheses: jest.fn().mockResolvedValue([]),
      };
      const evidenceService: any = overrides.evidenceService || {
        listEvidence: jest.fn(),
        evaluateHypothesisForUser: jest.fn(),
        createEvidence: jest.fn(),
      };
      const hypothesisModel: any = overrides.hypothesisModel || {
        find: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue([{ _id: hypothesisId }]),
        }),
        countDocuments: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(1) }),
      };
      const evidenceModel: any = {
        countDocuments: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(0) }),
      };
      const service = new CoachToolsService(
        projectsService,
        hypothesesService,
        {} as any,
        evidenceService,
        {} as any,
        hypothesisModel,
        evidenceModel,
      );
      return { service, projectsService, hypothesesService, evidenceService };
    };

    const makeCtx = (extra: Partial<CoachToolContext> = {}): CoachToolContext => ({
      userId: ownerId,
      threadId: 'thread_1',
      defaultProjectId: projectId.toString(),
      founderMessages: [],
      proposals: [],
      templates: [
        { slug: 'customer_interview', name: 'Customer Interview', bestForDimensions: ['desirability'] },
      ],
      storyMode: false,
      ideaDraft: null,
      ideaDraftChanged: false,
      ...extra,
    });

    const emptyTemplateModel: any = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          sort: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) }),
        }),
      }),
    };

    it('runs a multi-step Gemini function-calling loop, echoing thought signatures and call ids', async () => {
      const { service, hypothesesService } = makeToolsService({
        hypothesesService: {
          listHypotheses: jest.fn().mockResolvedValue([
            {
              _id: hypothesisId,
              statement: 'Clinic managers reorder supplies weekly by phone',
              dimension: 'desirability',
              impact: 'high',
              uncertainty: 'high',
              riskScore: 9,
              status: 'untested',
              origin: 'ai_suggested',
              evidenceSummary: { verifiedCount: 0, unverifiedCount: 0 },
            },
          ]),
        },
      });
      jest.spyOn(service, 'buildWorkspaceSnapshot').mockResolvedValue({
        projectId: projectId.toString(),
        label: '@DentFlow · 0 verified',
        text: 'Workspace: DentFlow',
      });
      const generateContent = jest
        .fn()
        .mockResolvedValueOnce({
          content: {
            role: 'model',
            parts: [
              {
                functionCall: { id: 'call_1', name: 'list_hypotheses', args: {} },
                thoughtSignature: 'sig-abc',
              },
            ],
          },
          usage,
        })
        .mockResolvedValueOnce({
          content: {
            role: 'model',
            parts: [{ text: '**Riskiest:** weekly reorders.\n* Interview 5 clinic managers.' }],
          },
          usage,
        });
      const agent = new CoachAgentService(
        { isConfigured: true, modelName: 'gemini-test', generateContent } as any,
        service,
        emptyTemplateModel,
      );

      const out = await agent.run({
        userId: ownerId,
        threadId: 'thread_1',
        mode: 'Challenge',
        history: [],
        userText: 'What is my riskiest assumption?',
        attachedProjectId: projectId.toString(),
      });

      expect(generateContent).toHaveBeenCalledTimes(2);
      const contents = generateContent.mock.calls[1][0].contents;
      expect(contents[1].parts[0].thoughtSignature).toBe('sig-abc');
      expect(contents[2].parts[0].functionResponse).toEqual(
        expect.objectContaining({ id: 'call_1', name: 'list_hypotheses' }),
      );
      expect(
        contents[2].parts[0].functionResponse.response.hypotheses[0].hypothesisId,
      ).toBe(hypothesisId.toString());
      expect(hypothesesService.listHypotheses).toHaveBeenCalledWith(projectId.toString(), ownerId);
      expect(out.text).toBe('Riskiest: weekly reorders.\n- Interview 5 clinic managers.');
      expect(out.toolTrace).toEqual([expect.objectContaining({ name: 'list_hypotheses', ok: true })]);
      expect(out.contextUsed).toBe('@DentFlow · 0 verified');
      expect(out.usage.totalTokens).toBe(4);
    });

    it('forces a plain-text answer once the tool step budget is exhausted', async () => {
      const { service } = makeToolsService();
      const generateContent = jest.fn().mockImplementation((req: any) =>
        Promise.resolve(
          req.toolMode === 'NONE'
            ? { content: { role: 'model', parts: [{ text: 'Here is what I found.' }] }, usage }
            : {
                content: {
                  role: 'model',
                  parts: [{ functionCall: { name: 'list_workspaces', args: {} } }],
                },
                usage,
              },
        ),
      );
      const agent = new CoachAgentService(
        { isConfigured: true, modelName: 'gemini-test', generateContent } as any,
        service,
        emptyTemplateModel,
      );
      const out = await agent.run({
        userId: ownerId,
        threadId: 'thread_1',
        mode: 'Synthesize',
        history: [],
        userText: 'Compare my ideas',
      });
      expect(generateContent).toHaveBeenCalledTimes(MAX_TOOL_STEPS + 1);
      expect(generateContent.mock.calls[MAX_TOOL_STEPS][0].toolMode).toBe('NONE');
      expect(out.text).toBe('Here is what I found.');
    });

    it("scopes tools to the signed-in founder and never reveals other users' workspaces", async () => {
      const { service } = makeToolsService({
        projectsService: {
          verifyProjectOwnership: jest.fn().mockRejectedValue(new ForbiddenException('Access denied')),
        },
      });
      const foreign = await service.execute(
        'get_scorecard',
        { projectId: new Types.ObjectId().toString() },
        makeCtx(),
      );
      expect(foreign.trace.ok).toBe(false);
      expect(foreign.response.error).toBe('Workspace not found or not accessible.');

      const noWorkspace = await service.execute(
        'list_hypotheses',
        {},
        makeCtx({ defaultProjectId: undefined }),
      );
      expect(String(noWorkspace.response.error)).toContain('No workspace selected');
    });

    it("only proposes approval cards and grounds evidence in the founder's own words", async () => {
      const { service, evidenceService } = makeToolsService();
      const ctx = makeCtx({
        founderMessages: [
          'I interviewed 6 clinic managers last week and 4 said they reorder supplies every Monday by phone.',
        ],
      });
      const evidenceArgs = {
        hypothesisIds: [hypothesisId.toString()],
        originType: 'participant_observation',
        direction: 'supports',
        title: 'Clinic manager interviews',
        findings: '4 of 6 clinic managers reorder supplies weekly by phone.',
        participantCount: 6,
      };

      const invented = await service.execute(
        'propose_evidence',
        { ...evidenceArgs, founderQuote: 'Clinics love the product and will pay for it' },
        ctx,
      );
      expect(invented.trace.ok).toBe(false);
      expect(ctx.proposals).toHaveLength(0);

      const grounded = await service.execute(
        'propose_evidence',
        { ...evidenceArgs, founderQuote: '4 said they reorder supplies every Monday by phone' },
        ctx,
      );
      expect(grounded.trace.ok).toBe(true);
      expect(grounded.response.status).toBe('proposed');
      expect(ctx.proposals[0]).toEqual(expect.objectContaining({ type: 'evidence', applied: false }));
      expect(ctx.proposals[0].meta).toContain('Verified origin');
      expect(ctx.proposals[0].payload?.projectId).toBe(projectId.toString());
      expect(evidenceService.createEvidence).not.toHaveBeenCalled();
    });

    it('rejects hypothesis ids from other workspaces and caps proposals per reply', async () => {
      const countDocuments = jest
        .fn()
        .mockReturnValue({ exec: jest.fn().mockResolvedValue(3) });
      const { service } = makeToolsService({
        hypothesisModel: {
          find: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) }),
          countDocuments,
        },
      });
      const ctx = makeCtx();
      const experimentArgs = {
        hypothesisIds: [new Types.ObjectId().toString()],
        templateSlug: 'customer_interview',
        title: 'Interview sprint',
        objective: 'Interview 10 clinic managers about how they reorder supplies.',
      };
      const foreign = await service.execute('propose_experiment', experimentArgs, ctx);
      expect(foreign.trace.ok).toBe(false);
      expect(String(foreign.response.error)).toContain('not saved hypotheses in this workspace');

      // Empty risk board: the error tells the model not to retry and to get the card applied first.
      countDocuments.mockReturnValueOnce({ exec: jest.fn().mockResolvedValue(0) });
      const emptyBoard = await service.execute('propose_experiment', experimentArgs, ctx);
      expect(String(emptyBoard.response.error)).toContain('no saved hypotheses yet');
      expect(ctx.proposals).toHaveLength(0);

      for (let i = 0; i < MAX_PROPOSALS_PER_TURN; i++) {
        await service.execute(
          'propose_hypothesis',
          {
            statement: `Clinic managers reorder supplies at least weekly (variant ${i})`,
            dimension: 'desirability',
            impact: 'high',
            uncertainty: 'medium',
          },
          ctx,
        );
      }
      expect(ctx.proposals).toHaveLength(MAX_PROPOSALS_PER_TURN);
      expect(ctx.proposals[0].meta).toBe('Desirability · Risk 6/9');
      const overflow = await service.execute(
        'propose_hypothesis',
        { statement: 'One more testable statement', dimension: 'viability', impact: 'high', uncertainty: 'high' },
        ctx,
      );
      expect(overflow.trace.ok).toBe(false);
      expect(ctx.proposals).toHaveLength(MAX_PROPOSALS_PER_TURN);
    });

    it('applies a card server-side from the stored payload exactly once, and reverts on failure', async () => {
      const threadObjectId = new Types.ObjectId();
      const threadDoc: any = {
        _id: threadObjectId,
        userId: new Types.ObjectId(ownerId),
        mentionProjectId: projectId,
        messages: [
          {
            id: 'a_1',
            role: 'ai',
            text: 'Try this',
            cards: [
              {
                id: 'c_1',
                type: 'risk',
                title: 'Add hypothesis to Risk Board',
                body: 'Clinic managers reorder weekly',
                applied: false,
                payload: {
                  projectId: projectId.toString(),
                  statement: 'Clinic managers reorder weekly',
                  dimension: 'desirability',
                  impact: 'high',
                  uncertainty: 'high',
                },
              },
              { id: 'c_2', type: 'script', title: 'DM', body: 'Hi there', applied: false },
            ],
          },
        ],
      };
      const updateOne = jest
        .fn()
        .mockReturnValue({ exec: jest.fn().mockResolvedValue({ matchedCount: 1, modifiedCount: 1 }) });
      const threadModel: any = {
        findById: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(threadDoc) }),
        updateOne,
      };
      const hypothesesService: any = {
        createHypothesis: jest.fn().mockResolvedValue({ _id: hypothesisId }),
      };
      const chatService = new ChatService(
        threadModel,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        { isAvailable: false } as any,
        {} as any,
        hypothesesService,
        {} as any,
        {} as any,
        {} as any,
      );

      const res = await chatService.applyCard(threadObjectId.toString(), 'a_1', 'c_1', ownerId);
      expect(hypothesesService.createHypothesis).toHaveBeenCalledWith(
        projectId.toString(),
        ownerId,
        expect.objectContaining({ statement: 'Clinic managers reorder weekly', origin: 'ai_suggested' }),
      );
      expect(res.result).toEqual({ kind: 'hypothesis', hypothesisId: hypothesisId.toString() });
      expect(updateOne.mock.calls[0][1]).toEqual({
        $set: { 'messages.$[m].cards.$[c].applied': true },
      });
      // The claim is guarded in the filter (not via modifiedCount, which timestamps would inflate).
      expect(updateOne.mock.calls[0][0]).toEqual({
        _id: threadObjectId,
        messages: {
          $elemMatch: { id: 'a_1', cards: { $elemMatch: { id: 'c_1', applied: { $ne: true } } } },
        },
      });
      expect(updateOne.mock.calls[0][2]).toEqual({
        arrayFilters: [{ 'm.id': 'a_1' }, { 'c.id': 'c_1' }],
        timestamps: false,
      });

      // A concurrent second click loses the atomic claim and writes nothing, even though a
      // timestamps-enabled update would still report modifiedCount 1.
      updateOne.mockReturnValueOnce({
        exec: jest.fn().mockResolvedValue({ matchedCount: 0, modifiedCount: 1 }),
      });
      await expect(
        chatService.applyCard(threadObjectId.toString(), 'a_1', 'c_1', ownerId),
      ).rejects.toThrow(BadRequestException);
      expect(hypothesesService.createHypothesis).toHaveBeenCalledTimes(1);

      // Copy-only cards have nothing to apply.
      await expect(
        chatService.applyCard(threadObjectId.toString(), 'a_1', 'c_2', ownerId),
      ).rejects.toThrow(BadRequestException);

      // A failed write releases the claim so the founder can retry.
      hypothesesService.createHypothesis.mockRejectedValueOnce(new BadRequestException('boom'));
      updateOne.mockClear();
      await expect(
        chatService.applyCard(threadObjectId.toString(), 'a_1', 'c_1', ownerId),
      ).rejects.toThrow('boom');
      expect(updateOne.mock.calls[1][1]).toEqual({
        $set: { 'messages.$[m].cards.$[c].applied': false },
      });
    });

    it('falls back to the deterministic coach when the Gemini agent fails', async () => {
      const threadDoc: any = {
        _id: new Types.ObjectId(),
        userId: new Types.ObjectId(ownerId),
        mode: 'Challenge',
        messages: [],
        save: jest.fn().mockResolvedValue(true),
      };
      const threadModel: any = {
        findById: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(threadDoc) }),
      };
      const agent: any = {
        isAvailable: true,
        run: jest.fn().mockRejectedValue(new Error('Gemini HTTP 503')),
      };
      const chatService = new ChatService(
        threadModel,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        { create: jest.fn().mockResolvedValue(true) } as any,
        agent,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );
      const updated = await chatService.sendMessage(threadDoc._id.toString(), ownerId, {
        text: 'Marketplace for used lab equipment',
      });
      expect(agent.run).toHaveBeenCalled();
      expect(updated.messages).toHaveLength(2);
      expect(updated.messages[1].provider).toBe('deterministic_fallback');
      expect(updated.messages[1].cards?.[0]?.type).toBe('survey');
      expect(threadDoc.save).toHaveBeenCalled();
    });

    it('builds alternating Gemini history with card outcomes and strips Markdown', () => {
      const contents = buildHistoryContents([
        { id: 'a0', role: 'ai', text: 'Welcome', createdAt: new Date() },
        { id: 'u1', role: 'user', text: 'Idea one', createdAt: new Date() },
        { id: 'u2', role: 'user', text: 'More detail', createdAt: new Date() },
        {
          id: 'a1',
          role: 'ai',
          text: 'Got it',
          cards: [{ id: 'c', type: 'risk', title: 'Add hypothesis', body: 'x', applied: true }],
          createdAt: new Date(),
        },
      ]);
      expect(contents.map((c) => c.role)).toEqual(['user', 'model']);
      expect(contents[0].parts).toHaveLength(2);
      expect(contents[1].parts[0].text).toContain('(applied by founder)');
      expect(sanitizeCoachText('## Plan\n**Bold** and *italic* with `code`')).toBe(
        'Plan\nBold and italic with code',
      );
    });
  });

  describe('Agent-facing data integrity & access fixes', () => {
    it('rejects evidence linked to hypotheses outside the workspace (NFR-001)', async () => {
      const evidenceModel: any = { create: jest.fn() };
      const hypothesisModel: any = {
        find: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) }),
        }),
      };
      const projectsService: any = {
        verifyProjectOwnership: jest.fn().mockResolvedValue({ _id: projectId }),
      };
      const evidenceService = new EvidenceService(evidenceModel, hypothesisModel, projectsService);
      const base = {
        originType: 'participant_observation' as const,
        direction: 'supports' as const,
        title: 'Interviews',
        findings: 'Four of six confirmed weekly reorders',
      };
      await expect(
        evidenceService.createEvidence(projectId.toString(), ownerId, {
          ...base,
          hypothesisIds: [new Types.ObjectId().toString()],
        }),
      ).rejects.toThrow('do not exist in this workspace');
      await expect(
        evidenceService.createEvidence(projectId.toString(), ownerId, {
          ...base,
          hypothesisIds: ['not-an-id'],
        }),
      ).rejects.toThrow('Invalid hypothesis id');
      expect(evidenceModel.create).not.toHaveBeenCalled();
    });

    it('checks workspace ownership before evaluating a hypothesis', async () => {
      const projectsService: any = {
        verifyProjectOwnership: jest.fn().mockRejectedValue(new ForbiddenException()),
      };
      const evidenceService = new EvidenceService({} as any, {} as any, projectsService);
      await expect(
        evidenceService.evaluateHypothesisForUser(
          projectId.toString(),
          hypothesisId.toString(),
          otherUserId,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('restricts global methodology and survey writes to admins', () => {
      const guard = new AdminGuard();
      const ctxFor = (role: string) =>
        ({
          switchToHttp: () => ({ getRequest: () => ({ user: { userId: ownerId, role } }) }),
        }) as any;
      expect(() => guard.canActivate(ctxFor('founder'))).toThrow(ForbiddenException);
      expect(guard.canActivate(ctxFor('admin'))).toBe(true);
    });

    it('starts new scorecards with zero verified points until evidence exists (BR-01)', () => {
      const computed = computeProjectScorecard(createDefaultScorecardMap());
      expect(computed.verifiedPercent).toBe(0);
      expect(computed.selfAssessedPercent).toBe(computed.totalPercent);
      expect(getClarityVerdict(85)).toBe('Green Light');
      expect(getClarityVerdict(70)).toBe('High Potential');
      expect(getClarityVerdict(50)).toBe('Refine & Explore');
      expect(getClarityVerdict(49)).toBe('Rework Required');
    });
  });

  describe('Account takeover & cross-user data hardening', () => {
    const CLIENT_ID = 'test-client.apps.googleusercontent.com';
    const nowMs = Date.UTC(2026, 11, 5);
    const validClaims = () => ({
      aud: CLIENT_ID,
      iss: 'https://accounts.google.com',
      exp: String(Math.floor(nowMs / 1000) + 600),
      email_verified: 'true',
      sub: '108123456789012345678',
      email: 'Victim@Gmail.com',
      name: 'Real Victim',
      picture: 'https://lh3.googleusercontent.com/a/victim',
    });

    const makeAuth = (opts: { clientId?: string; existingUser?: any } = {}) => {
      const userModel: any = {
        findOne: jest.fn().mockImplementation((query: any) => ({
          exec: jest.fn().mockResolvedValue(
            opts.existingUser &&
              ((query.email && query.email === opts.existingUser.email) ||
                (query.googleId && query.googleId === opts.existingUser.googleId))
              ? opts.existingUser
              : null,
          ),
        })),
        create: jest.fn().mockImplementation((doc: any) =>
          Promise.resolve({ ...doc, _id: new Types.ObjectId(), save: jest.fn() }),
        ),
      };
      const profileModel: any = {
        findOne: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue({
            userId: new Types.ObjectId(),
            experienceMode: 'beginner',
            toObject() {
              return { experienceMode: 'beginner' };
            },
          }),
        }),
      };
      const authService = new AuthService(
        userModel,
        profileModel,
        { signAsync: jest.fn().mockResolvedValue('signed.jwt') } as any,
        { get: jest.fn((key: string) => (key === 'GOOGLE_CLIENT_ID' ? opts.clientId ?? '' : '')) } as any,
      );
      return { authService, userModel };
    };

    const mockTokenInfo = (payload: any, ok = true) =>
      jest
        .spyOn(global, 'fetch')
        .mockResolvedValue({ ok, json: async () => payload } as any);

    afterEach(() => jest.restoreAllMocks());

    it('accepts only Google-issued, unexpired, verified tokens minted for this app', () => {
      const identity = validateGoogleIdTokenClaims(validClaims(), CLIENT_ID, nowMs);
      expect(identity).toEqual({
        googleId: '108123456789012345678',
        email: 'victim@gmail.com',
        name: 'Real Victim',
        picture: 'https://lh3.googleusercontent.com/a/victim',
      });
      const bad: Array<[string, Record<string, any>]> = [
        ['other app', { aud: 'attacker-app.apps.googleusercontent.com' }],
        ['issuer', { iss: 'https://evil.example' }],
        ['expired', { exp: String(Math.floor(nowMs / 1000) - 1) }],
        ['unverified email', { email_verified: 'false' }],
        ['missing sub', { sub: '' }],
      ];
      for (const [, override] of bad) {
        expect(() =>
          validateGoogleIdTokenClaims({ ...validClaims(), ...override }, CLIENT_ID, nowMs),
        ).toThrow(UnauthorizedException);
      }
      expect(() => validateGoogleIdTokenClaims(validClaims(), '', nowMs)).toThrow(
        UnauthorizedException,
      );
    });

    it('refuses Google sign-in without a verifiable ID token (no email-only takeover)', async () => {
      const victim = { email: 'victim@gmail.com', authProvider: 'local', save: jest.fn() };
      const { authService, userModel } = makeAuth({ clientId: CLIENT_ID, existingUser: victim });
      const fetchSpy = jest.spyOn(global, 'fetch');

      await expect(
        authService.googleLogin({ email: 'victim@gmail.com', name: 'Attacker' } as any),
      ).rejects.toThrow(UnauthorizedException);
      expect(userModel.findOne).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();

      // Without GOOGLE_CLIENT_ID the audience cannot be checked, so the server fails closed.
      const unconfigured = makeAuth({ clientId: '' });
      await expect(
        unconfigured.authService.googleLogin({ idToken: 'header.payload.sig' }),
      ).rejects.toThrow(ServiceUnavailableException);

      // A token Google rejects never reaches the user lookup.
      mockTokenInfo({ error: 'invalid_token' }, false);
      await expect(authService.googleLogin({ idToken: 'forged' })).rejects.toThrow(
        UnauthorizedException,
      );
      expect(userModel.findOne).not.toHaveBeenCalled();
    });

    it('discards pre-set passwords on first verified Google link and blocks mismatched Google ids', async () => {
      const claims = { ...validClaims(), exp: String(Math.floor(Date.now() / 1000) + 600) };
      // An attacker pre-registered the victim's email with a password they know.
      const attackerHash = await bcrypt.hash('attacker-knows-this', 4);
      const preRegistered: any = {
        _id: new Types.ObjectId(),
        email: 'victim@gmail.com',
        name: 'Victim',
        authProvider: 'local',
        passwordHash: attackerHash,
        save: jest.fn().mockResolvedValue(true),
      };
      const { authService } = makeAuth({ clientId: CLIENT_ID, existingUser: preRegistered });
      mockTokenInfo(claims);

      const res = await authService.googleLogin({ idToken: 'real.google.token' });
      expect(res.accessToken).toBe('signed.jwt');
      expect(preRegistered.googleId).toBe(claims.sub);
      expect(preRegistered.authProvider).toBe('google');
      expect(preRegistered.passwordHash).not.toBe(attackerHash);
      expect(await bcrypt.compare('attacker-knows-this', preRegistered.passwordHash)).toBe(false);

      // The same email already bound to another real Google account cannot be taken over.
      const linkedElsewhere: any = {
        email: 'victim@gmail.com',
        authProvider: 'google',
        googleId: '999999999999999999999',
        save: jest.fn(),
      };
      const other = makeAuth({ clientId: CLIENT_ID, existingUser: linkedElsewhere });
      mockTokenInfo(claims);
      await expect(other.authService.googleLogin({ idToken: 'real.google.token' })).rejects.toThrow(
        'linked to a different Google account',
      );
      expect(linkedElsewhere.save).not.toHaveBeenCalled();
    });

    it('creates new Google users with an unguessable password and refuses password login for them', async () => {
      const claims = { ...validClaims(), exp: String(Math.floor(Date.now() / 1000) + 600) };
      const { authService, userModel } = makeAuth({ clientId: CLIENT_ID });
      mockTokenInfo(claims);
      await authService.googleLogin({ idToken: 'real.google.token' });
      const created = userModel.create.mock.calls[0][0];
      expect(created.googleId).toBe(claims.sub);
      expect(await bcrypt.compare(claims.sub, created.passwordHash)).toBe(false);

      // Legacy Google accounts were hashed from guessable values such as "google_<email>".
      const legacy: any = {
        email: 'demo@gmail.com',
        authProvider: 'google',
        googleId: 'google_demo@gmail.com',
        passwordHash: await bcrypt.hash('google_demo@gmail.com', 4),
      };
      const legacyAuth = makeAuth({ existingUser: legacy });
      await expect(
        legacyAuth.authService.login({ email: 'demo@gmail.com', password: 'google_demo@gmail.com' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('restricts the cross-user journey tracker and reminder trigger to admins', () => {
      const guards: any[] = Reflect.getMetadata(GUARDS_METADATA, NotificationsController) || [];
      expect(guards).toContain(AdminGuard);
    });
  });

  describe('Idea story in chat: guided interview, IdeaEvidence Framework scoring & workspace creation', () => {
    const fullStory = {
      idea: 'An app that predicts when small dental clinics will run out of consumables.',
      targetCustomer: 'Practice managers at 1-3 chair dental clinics in Colombo',
      problem: 'They discover stockouts mid-procedure and rush-order at premium prices.',
      currentAlternatives: 'Paper checklists and calling the supplier when something runs out',
      stage: 'Just an idea',
      businessModel: 'Monthly subscription per clinic',
      founderFit: 'My sister runs a dental clinic and I am a backend developer',
      evidenceSoFar: 'None yet',
    };

    const makeStoryTools = () =>
      new CoachToolsService(
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

    const storyCtx = (extra: Partial<CoachToolContext> = {}): CoachToolContext => ({
      userId: ownerId,
      threadId: 'thread_story',
      founderMessages: [],
      proposals: [],
      templates: [],
      storyMode: true,
      ideaDraft: null,
      ideaDraftChanged: false,
      ...extra,
    });

    const allScores = (score = 3) =>
      CLARITY_PARAM_IDS.map((paramId) => ({ paramId, score, reason: `Reason for ${paramId}` }));

    const scoreArgs = (extra: Record<string, unknown> = {}) => ({
      workspaceName: 'DentFlow',
      tagline: 'Clinic Inventory Tracker',
      oneLiner: 'Predicts consumable stockouts for small dental clinics.',
      category: 'software',
      stage: 'idea',
      scores: allScores(),
      hypotheses: [
        {
          statement: 'Practice managers hit a stockout at least monthly.',
          dimension: 'desirability',
          impact: 'high',
          uncertainty: 'high',
        },
      ],
      ...extra,
    });

    it('rejects placeholder facts so the agent still asks about them', async () => {
      // Seen live: one sentence about the idea came back with filler for facts the founder never gave.
      const tools = makeStoryTools();
      const ctx = storyCtx();
      const res = await tools.execute(
        'record_idea_facts',
        {
          facts: {
            idea: fullStory.idea,
            evidenceSoFar: 'None yet mentioned',
            founderFit: 'Dental clinic owners (implied or unstated)',
            businessModel: 'Unknown',
            currentAlternatives: 'N/A',
            problem: '??',
          },
        },
        ctx,
      );
      expect(res.trace.ok).toBe(true);
      expect(res.response.recorded).toEqual(['idea']);
      expect(String(res.response.notSaved)).toContain('evidenceSoFar');
      expect(ctx.ideaDraft?.facts).toEqual({ idea: fullStory.idea });
      expect(ctx.ideaDraft?.checklist.find((c) => c.key === 'founderFit')?.filled).toBe(false);

      // Only placeholders: the call fails with guidance and nothing changes.
      const onlyFiller = await tools.execute(
        'record_idea_facts',
        { facts: { founderFit: 'Not stated' } },
        storyCtx(),
      );
      expect(onlyFiller.trace.ok).toBe(false);
      expect(String(onlyFiller.response.error)).toContain('Leave a fact out');

      // Real answers that happen to be negative are still accepted.
      const negative = mergeIdeaFacts(null, {
        evidenceSoFar: 'None yet',
        currentAlternatives: 'Nothing, they rely on WhatsApp and Google Drive links',
      });
      expect(negative.recorded).toEqual(['evidenceSoFar', 'currentAlternatives']);
      expect(negative.rejected).toEqual([]);
    });

    it('records only stated facts, tracks missing required facts, and is limited to story mode', async () => {
      const tools = makeStoryTools();
      expect(tools.declarations(storyCtx()).map((d) => d.name)).toEqual(
        expect.arrayContaining(['record_idea_facts', 'score_idea_and_propose_workspace']),
      );
      expect(tools.declarations(storyCtx({ storyMode: false })).map((d) => d.name)).not.toContain(
        'record_idea_facts',
      );

      const ctx = storyCtx();
      const partial = await tools.execute(
        'record_idea_facts',
        { facts: { idea: fullStory.idea, targetCustomer: '  ', madeUpKey: 'ignored' } },
        ctx,
      );
      expect(partial.trace.ok).toBe(true);
      expect(partial.response.recorded).toEqual(['idea']);
      expect(partial.response.complete).toBe(false);
      expect((partial.response.missingRequired as any[]).map((m) => m.key)).toContain('targetCustomer');
      expect(ctx.ideaDraftChanged).toBe(true);
      expect(ctx.ideaDraft?.facts).toEqual({ idea: fullStory.idea });
      expect(ctx.ideaDraft?.checklist.find((c) => c.key === 'idea')?.filled).toBe(true);

      const rest = await tools.execute('record_idea_facts', { facts: fullStory }, ctx);
      expect(rest.response.complete).toBe(true);

      // Workspace mode and chats that already produced a workspace cannot use story tools.
      const attached = await tools.execute(
        'record_idea_facts',
        { facts: { idea: 'x' } },
        storyCtx({ storyMode: false, defaultProjectId: projectId.toString() }),
      );
      expect(attached.trace.ok).toBe(false);
      const done = await tools.execute(
        'record_idea_facts',
        { facts: { idea: 'another idea entirely' } },
        storyCtx({ ideaDraft: { ...mergeIdeaFacts(null, fullStory).draft, projectId } }),
      );
      expect(String(done.response.error)).toContain('already created');
    });

    it('scores a complete story on all 20 parameters as unverified and proposes one workspace card', async () => {
      const tools = makeStoryTools();
      const incomplete = await tools.execute(
        'score_idea_and_propose_workspace',
        scoreArgs(),
        storyCtx({ ideaDraft: mergeIdeaFacts(null, { idea: fullStory.idea }).draft }),
      );
      expect(String(incomplete.response.error)).toContain('not complete');

      const ctx = storyCtx({ ideaDraft: mergeIdeaFacts(null, fullStory).draft });
      const missingParams = await tools.execute(
        'score_idea_and_propose_workspace',
        scoreArgs({ scores: allScores().slice(0, 19) }),
        ctx,
      );
      expect(String(missingParams.response.error)).toContain('Missing: diff');

      // Over-max scores are clamped (pain max 6), and a story never yields verified points.
      const scores = allScores(3).map((s) => (s.paramId === 'pain' ? { ...s, score: 99 } : s));
      const res = await tools.execute('score_idea_and_propose_workspace', scoreArgs({ scores }), ctx);
      expect(res.trace.ok).toBe(true);
      const card = ctx.proposals[0];
      expect(card.type).toBe('workspace');
      expect(card.payload?.scorecard.problem.pain).toEqual({ score: 6, verified: false });
      const allUnverified = SCORECARD_DEFINITIONS.every((d) =>
        d.params.every((p) => card.payload?.scorecard[d.key][p.id].verified === false),
      );
      expect(allUnverified).toBe(true);
      // 19 params at 3 + pain at 6 = 63
      expect(res.response.totalPercent).toBe(63);
      expect(res.response.verdict).toBe('Refine & Explore');
      expect(card.meta).toBe('IdeaEvidence Framework 63% · Refine & Explore');
      expect(card.payload?.title).toBe('DentFlow — Clinic Inventory Tracker');
      expect(ctx.ideaDraft?.lastScore).toEqual({ totalPercent: 63, verdict: 'Refine & Explore' });

      const second = await tools.execute('score_idea_and_propose_workspace', scoreArgs(), ctx);
      expect(String(second.response.error)).toContain('already included');
    });

    it('switches the system prompt to the idea story interview when no workspace is attached', () => {
      const prompt = buildCoachSystemPrompt({
        mode: 'Challenge',
        snapshot: null,
        ideaDraft: mergeIdeaFacts(null, { idea: fullStory.idea }).draft,
        today: '2026-12-05',
      });
      expect(prompt).toContain('IDEA STORY MODE');
      expect(prompt).toContain(fullStory.idea);
      expect(prompt).toContain('Target customer [targetCustomer, required]: (missing)');
      expect(prompt).not.toContain('CHALLENGE mode');
    });

    const makeWorkspaceChat = (overrides: { threadClaimMatched?: number; createFails?: boolean } = {}) => {
      const threadObjectId = new Types.ObjectId();
      const scored = { ...mergeIdeaFacts(null, fullStory).draft };
      const card = {
        id: 'c_ws',
        type: 'workspace',
        title: 'Create workspace: DentFlow',
        body: 'Predicts stockouts',
        applied: false,
        payload: {
          title: 'DentFlow — Clinic Inventory Tracker',
          oneLiner: 'Predicts consumable stockouts for small dental clinics.',
          valueProposition: 'Never run out mid-procedure.',
          category: 'software',
          stage: 'not-a-stage',
          facts: { ...fullStory, pricing: 'LKR 5,000 / month' },
          // Tampered values in storage are clamped and forced unverified on apply.
          scorecard: { problem: { pain: { score: 50, verified: true } } },
          totalPercent: 40,
          verdict: 'Rework Required',
          hypotheses: [
            { statement: 'Managers hit a stockout monthly.', dimension: 'desirability', impact: 'high', uncertainty: 'bogus' },
            { statement: 'short' },
          ],
        },
      };
      const threadDoc: any = {
        _id: threadObjectId,
        userId: new Types.ObjectId(ownerId),
        ideaDraft: scored,
        messages: [{ id: 'a_ws', role: 'ai', text: 'Scored', cards: [card] }],
      };
      const updateOne = jest.fn().mockImplementation((filter: any) => ({
        exec: jest.fn().mockResolvedValue({
          matchedCount:
            filter['ideaDraft.projectId'] === null ? (overrides.threadClaimMatched ?? 1) : 1,
        }),
      }));
      const threadModel: any = {
        findById: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(threadDoc) }),
        updateOne,
      };
      const onboardingService: any = {
        createWorkspaceFromChatStory: overrides.createFails
          ? jest.fn().mockRejectedValue(new Error('db down'))
          : jest.fn().mockImplementation((_u: string, input: any) => Promise.resolve({ _id: input.projectId })),
      };
      const chatService = new ChatService(
        threadModel,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        { isAvailable: false } as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        onboardingService,
      );
      return { chatService, threadModel, updateOne, onboardingService, threadObjectId };
    };

    it('creates the workspace from the stored story once, re-validated, and attaches it to the chat', async () => {
      const { chatService, updateOne, onboardingService, threadObjectId } = makeWorkspaceChat();
      const res = await chatService.applyCard(threadObjectId.toString(), 'a_ws', 'c_ws', ownerId);

      expect(onboardingService.createWorkspaceFromChatStory).toHaveBeenCalledTimes(1);
      const [userArg, input] = onboardingService.createWorkspaceFromChatStory.mock.calls[0];
      expect(userArg).toBe(ownerId);
      expect(input.title).toBe('DentFlow — Clinic Inventory Tracker');
      expect(input.stage).toBe('idea');
      expect(input.scorecard.problem.pain).toEqual({ score: 6, verified: false });
      expect(input.scorecard.founder.diff).toEqual({ score: 0, verified: false });
      expect(input.hypotheses).toHaveLength(1);
      expect(input.hypotheses[0].uncertainty).toBe('high');
      expect(input.brief.targetAudience).toBe(fullStory.targetCustomer);
      expect(input.brief.revenueHypothesis).toBe('Monthly subscription per clinic — Pricing: LKR 5,000 / month');
      expect(input.brief.clarificationQa.map((qa: any) => qa.question)).toContain('Founder fit');

      // The thread was claimed with the same pre-allocated id before creation...
      const claimCall = updateOne.mock.calls.find((c: any[]) => c[0]['ideaDraft.projectId'] === null);
      expect(claimCall[1].$set['ideaDraft.projectId']).toEqual(input.projectId);
      // ...and the new workspace is attached so the conversation continues with its context.
      const attachCall = updateOne.mock.calls.find((c: any[]) => c[1]?.$set?.mentionProjectId);
      expect(attachCall[1].$set.mentionProjectId).toEqual(input.projectId);
      expect(res.result).toEqual(
        expect.objectContaining({ kind: 'workspace', projectId: input.projectId.toString() }),
      );
    });

    it('refuses a second workspace per chat and releases claims when creation fails', async () => {
      const lost = makeWorkspaceChat({ threadClaimMatched: 0 });
      await expect(
        lost.chatService.applyCard(lost.threadObjectId.toString(), 'a_ws', 'c_ws', ownerId),
      ).rejects.toThrow('already created');
      expect(lost.onboardingService.createWorkspaceFromChatStory).not.toHaveBeenCalled();
      // The card claim was released.
      expect(
        lost.updateOne.mock.calls.some(
          (c: any[]) => c[1]?.$set?.['messages.$[m].cards.$[c].applied'] === false,
        ),
      ).toBe(true);

      const failing = makeWorkspaceChat({ createFails: true });
      await expect(
        failing.chatService.applyCard(failing.threadObjectId.toString(), 'a_ws', 'c_ws', ownerId),
      ).rejects.toThrow('db down');
      expect(
        failing.updateOne.mock.calls.some((c: any[]) => c[1]?.$unset?.['ideaDraft.projectId'] === ''),
      ).toBe(true);
    });

    it('persists the idea story the agent recorded during a reply', async () => {
      const threadDoc: any = {
        _id: new Types.ObjectId(),
        userId: new Types.ObjectId(ownerId),
        mode: 'Challenge',
        messages: [],
        save: jest.fn().mockResolvedValue(true),
        markModified: jest.fn(),
      };
      const draft = mergeIdeaFacts(null, { idea: fullStory.idea }).draft;
      const agent: any = {
        isAvailable: true,
        run: jest.fn().mockResolvedValue({
          text: 'Who exactly feels this pain?',
          cards: [],
          toolTrace: [{ name: 'record_idea_facts', ok: true }],
          contextUsed: 'Idea Discovery',
          steps: 2,
          usage: { promptTokens: 1, outputTokens: 1, totalTokens: 2 },
          modelName: 'gemini-test',
          ideaDraft: draft,
        }),
      };
      const chatService = new ChatService(
        { findById: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(threadDoc) }) } as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        { create: jest.fn().mockResolvedValue(true) } as any,
        agent,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );
      await chatService.sendMessage(threadDoc._id.toString(), ownerId, { text: fullStory.idea });
      expect(agent.run.mock.calls[0][0].ideaDraft).toBeNull();
      expect(threadDoc.ideaDraft.facts).toEqual({ idea: fullStory.idea });
      expect(threadDoc.markModified).toHaveBeenCalledWith('ideaDraft');
      expect(threadDoc.save).toHaveBeenCalled();
    });

    it('builds the workspace with the story scorecard and rolls back when a core record fails', async () => {
      const newProjectId = new Types.ObjectId();
      const projectModel: any = {
        create: jest.fn().mockImplementation((doc: any) => Promise.resolve({ ...doc })),
        deleteOne: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
      };
      const briefModel: any = {
        create: jest.fn().mockRejectedValue(new Error('brief validation failed')),
        deleteMany: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
      };
      const hypothesisModel: any = {
        insertMany: jest.fn(),
        deleteMany: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
      };
      const methodologyService: any = { generateProjectRecommendations: jest.fn() };
      const onboarding = new OnboardingService(
        {} as any,
        {} as any,
        {} as any,
        projectModel,
        briefModel,
        hypothesisModel,
        methodologyService,
      );
      const scorecard = { problem: { pain: { score: 4, verified: false } } };
      await expect(
        onboarding.createWorkspaceFromChatStory(ownerId, {
          projectId: newProjectId,
          title: 'DentFlow — Clinic Inventory Tracker',
          shortSummary: 'Predicts stockouts',
          category: 'software',
          stage: 'idea',
          scorecard,
          brief: {
            rawDescription: 'x',
            problemStatement: 'x',
            targetAudience: 'x',
            valueProposition: 'x',
            existingAlternatives: 'x',
            revenueHypothesis: 'x',
            keyConstraints: '',
            clarificationQa: [],
          },
          hypotheses: [],
        }),
      ).rejects.toThrow('brief validation failed');
      expect(projectModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ _id: newProjectId, scorecard, status: 'active' }),
      );
      expect(projectModel.deleteOne).toHaveBeenCalledWith({ _id: newProjectId });
      expect(methodologyService.generateProjectRecommendations).not.toHaveBeenCalled();
    });
  });

  describe('Benchmarks: Idea Matching, Versioning & Agentic AI Integration', () => {
    it('matches Non-IT and IT ideas to the right sector benchmarks instead of a single static default', () => {
      const pool = [
        {
          id: 'airbnb',
          slug: 'airbnb',
          name: 'Airbnb (2008)',
          group: 'it' as const,
          categoryTag: 'Marketplaces & On-Demand',
          notes: 'First paying conference airbed guests in NYC.',
          sources: [],
          dims: { problem: 24, market: 24, readiness: 14, monetization: 18, founder: 14 },
          totalPercent: 94,
          isDefault: true,
          sortOrder: 1,
          isActive: true,
        },
        {
          id: 'canva',
          slug: 'canva',
          name: 'Canva (2012)',
          group: 'it' as const,
          categoryTag: 'B2B SaaS & Productivity',
          notes: '50,000 waitlist signups and SaaS design tool validation.',
          sources: [],
          dims: { problem: 25, market: 25, readiness: 15, monetization: 20, founder: 15 },
          totalPercent: 100,
          isDefault: false,
          sortOrder: 2,
          isActive: true,
        },
        {
          id: 'chipotle',
          slug: 'chipotle',
          name: 'Chipotle (1993)',
          group: 'non_it' as const,
          categoryTag: 'Retail & F&B',
          notes: 'Neighborhood restaurant sold 1,000+ burritos/day near university.',
          sources: [],
          dims: { problem: 21, market: 23, readiness: 14, monetization: 19, founder: 14 },
          totalPercent: 91,
          isDefault: true,
          sortOrder: 1,
          isActive: true,
        },
        {
          id: 'amul',
          slug: 'amul',
          name: 'Amul (1946)',
          group: 'non_it' as const,
          categoryTag: 'Agriculture & Agri-Processing',
          notes: 'Smallholder milk cooperative bypassing middlemen.',
          sources: [],
          dims: { problem: 23, market: 22, readiness: 13, monetization: 18, founder: 14 },
          totalPercent: 90,
          isDefault: false,
          sortOrder: 2,
          isActive: true,
        },
      ];

      const dairyRes = rankBenchmarksForIdea(
        {
          title: 'Valley Milk Coop',
          shortSummary: 'Fresh dairy milk collected directly from farmers',
          category: 'physical_product',
          stage: 'idea',
        },
        pool,
      );
      expect(dairyRes.projectGroup).toBe('non_it');
      expect(dairyRes.recommended[0].slug).toBe('amul');

      const saasRes = rankBenchmarksForIdea(
        {
          title: 'Deckly SaaS',
          shortSummary: 'Collaborative presentation workflow SaaS for remote teams',
          category: 'software',
          stage: 'mvp_testing',
        },
        pool,
      );
      expect(saasRes.projectGroup).toBe('it');
      expect(saasRes.recommended[0].slug).toBe('canva');
    });

    it('exposes get_matched_benchmarks, enriched get_scorecard, and snapshot context to Agentic AI safely', async () => {
      const wsId = new Types.ObjectId();
      const scorecard = createDefaultScorecardMap();
      const customBench = {
        id: 'custom_bakery',
        name: 'Neighborhood Bakehouse',
        categoryTag: 'Retail & F&B',
        totalPercent: 80,
        dims: { problem: 20, market: 20, readiness: 12, monetization: 16, founder: 12 },
        notes: 'Morning walk-in pre-orders',
      };
      const projectDoc = {
        _id: wsId,
        title: 'WarmCrumb Bakery',
        shortSummary: 'Artisan sourdough near campus',
        category: 'retail',
        stage: 'solution_validation',
        scorecard,
        customBenchmarks: [customBench],
      };

      const projectsService: any = {
        verifyProjectOwnership: jest.fn().mockImplementation((_pid: string, uid: string) => {
          if (uid !== ownerId) throw new ForbiddenException('Denied');
          return Promise.resolve(projectDoc);
        }),
        getProjectDetails: jest.fn().mockResolvedValue({
          project: projectDoc,
          brief: {
            problemStatement: 'Fresh bread runs out before 9am',
            targetAudience: 'Daily commuters',
            valueProposition: 'Warm pre-ordered loaves',
          },
        }),
      };

      const matchedResult = {
        projectGroup: 'non_it',
        inferredSectors: ['Retail & F&B'],
        totalAvailable: 2,
        itCount: 0,
        nonItCount: 2,
        recommended: [
          {
            id: 'chipotle',
            slug: 'chipotle',
            name: 'Chipotle (1993)',
            group: 'non_it',
            categoryTag: 'Retail & F&B',
            totalPercent: 91,
            matchScore: 86,
            matchReasons: ['Matches Non-IT / real-world venture model', 'Same sector: Retail & F&B'],
            notes: '1,000+ burritos/day near university',
            dims: { problem: 21, market: 23, readiness: 14, monetization: 19, founder: 14 },
          },
        ],
        allRanked: [
          {
            id: 'chipotle',
            slug: 'chipotle',
            name: 'Chipotle (1993)',
            group: 'non_it',
            categoryTag: 'Retail & F&B',
            totalPercent: 91,
            matchScore: 86,
            matchReasons: ['Same sector: Retail & F&B'],
            notes: '1,000+ burritos/day near university',
            dims: { problem: 21, market: 23, readiness: 14, monetization: 19, founder: 14 },
          },
          {
            id: 'aravind',
            slug: 'aravind',
            name: 'Aravind Eye Care (1976)',
            group: 'non_it',
            categoryTag: 'Healthcare & Wellness',
            totalPercent: 93,
            matchScore: 60,
            matchReasons: ['Matches Non-IT'],
            notes: '11-bed eye clinic',
            dims: { problem: 24, market: 24, readiness: 14, monetization: 17, founder: 14 },
          },
        ],
      };
      const methodologyService: any = {
        getMatchedBenchmarksForProject: jest.fn().mockResolvedValue(matchedResult),
      };
      const hypothesisModel: any = {
        find: jest.fn().mockReturnValue({
          sort: jest.fn().mockReturnValue({
            limit: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) }),
          }),
        }),
      };
      const evidenceModel: any = {
        countDocuments: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(0) }),
      };

      const tools = new CoachToolsService(
        projectsService,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        hypothesisModel,
        evidenceModel,
        methodologyService,
      );

      const ctx: CoachToolContext = {
        userId: ownerId,
        threadId: 't1',
        defaultProjectId: wsId.toString(),
        founderMessages: ['Checking benchmarks'],
        proposals: [],
        templates: [],
        storyMode: false,
        ideaDraft: null,
        ideaDraftChanged: false,
      };

      const declNames = tools.declarations(ctx).map((d) => d.name);
      expect(declNames).toContain('get_matched_benchmarks');

      const matchedCall = await tools.execute('get_matched_benchmarks', {}, ctx);
      expect(matchedCall.trace.ok).toBe(true);
      expect((matchedCall.response.benchmarks as any[])[0].slug).toBe('chipotle');
      expect((matchedCall.response.benchmarks as any[])[0].gapsVsIdea).toHaveProperty('problem');
      expect((matchedCall.response.customBenchmarks as any[])[0].name).toBe('Neighborhood Bakehouse');

      const filteredCall = await tools.execute(
        'get_matched_benchmarks',
        { query: 'aravind' },
        ctx,
      );
      expect((filteredCall.response.benchmarks as any[]).map((b) => b.slug)).toEqual(['aravind']);

      const scorecardCall = await tools.execute('get_scorecard', {}, ctx);
      expect((scorecardCall.response.topMatchedBenchmark as any).name).toBe('Chipotle (1993)');
      expect(scorecardCall.response.customBenchmarkCount).toBe(1);

      const snap = await tools.buildWorkspaceSnapshot(wsId.toString(), ownerId);
      expect(snap?.text).toContain('Closest matched benchmark: "Chipotle (1993)"');
      expect(snap?.text).toContain('Founder custom comparisons: Neighborhood Bakehouse (80%)');

      const unauthorized = await tools.execute(
        'get_matched_benchmarks',
        {},
        { ...ctx, userId: otherUserId },
      );
      expect(unauthorized.trace.ok).toBe(false);
    });

    it('keeps Non-IT benchmarks untouched during IT Replace import and supports version restore', async () => {
      let presetStore: any[] = [
        {
          slug: 'airbnb',
          name: 'Airbnb (2008)',
          group: 'it',
          categoryTag: 'Marketplace',
          notes: 'Airbed guests',
          sources: [],
          dims: { problem: 24, market: 24, readiness: 14, monetization: 18, founder: 14 },
          totalPercent: 94,
          isDefault: true,
          sortOrder: 1,
          isActive: true,
        },
        {
          slug: 'starbucks_early',
          name: 'Starbucks (Pike Place)',
          group: 'non_it',
          categoryTag: 'Retail & F&B',
          notes: 'High repeat traffic',
          sources: [],
          dims: { problem: 23, market: 23, readiness: 13, monetization: 18, founder: 14 },
          totalPercent: 91,
          isDefault: true,
          sortOrder: 1,
          isActive: true,
        },
      ];
      const versionStore: any[] = [];

      const matchFilter = (doc: any, filter: Record<string, any> = {}) =>
        Object.entries(filter).every(([k, v]) => {
          if (v && typeof v === 'object' && '$ne' in v) return doc[k] !== v.$ne;
          return doc[k] === v;
        });

      const benchmarkModel: any = {
        countDocuments: jest.fn(() => ({
          exec: jest.fn(async () => presetStore.length),
        })),
        find: jest.fn((filter: any = {}) => {
          const rows = presetStore.filter((d) => matchFilter(d, filter));
          const chain: any = {
            select: () => chain,
            sort: () => chain,
            lean: () => chain,
            exec: jest.fn(async () => rows.map((r) => ({ ...r }))),
          };
          return chain;
        }),
        findOne: jest.fn((filter: any = {}) => {
          const doc = presetStore.find((d) => matchFilter(d, filter)) || null;
          if (doc) doc.save = jest.fn(async () => doc);
          const chain: any = {
            sort: () => chain,
            exec: jest.fn(async () => doc),
          };
          return chain;
        }),
        exists: jest.fn((filter: any = {}) => ({
          exec: jest.fn(async () => presetStore.some((d) => matchFilter(d, filter))),
        })),
        deleteMany: jest.fn((filter: any = {}) => ({
          exec: jest.fn(async () => {
            presetStore = presetStore.filter((d) => !matchFilter(d, filter));
          }),
        })),
        insertMany: jest.fn(async (items: any[]) => {
          presetStore.push(...items.map((i) => ({ ...i })));
        }),
      };

      const versionModel: any = {
        countDocuments: jest.fn(() => ({
          exec: jest.fn(async () => versionStore.length),
        })),
        create: jest.fn(async (doc: any) => {
          const saved = { ...doc, createdAt: new Date() };
          versionStore.push(saved);
          return saved;
        }),
        findOne: jest.fn((filter?: any) => {
          const match = filter
            ? versionStore.find((v) => v.versionNumber === filter.versionNumber) || null
            : [...versionStore].sort((a, b) => b.versionNumber - a.versionNumber)[0] || null;
          const chain: any = {
            sort: () => chain,
            select: () => chain,
            lean: () => chain,
            exec: jest.fn(async () => (match ? { ...match } : null)),
          };
          return chain;
        }),
        updateMany: jest.fn((_filter: any, update: any) => ({
          exec: jest.fn(async () => {
            if (update?.$set?.isActive === false) {
              versionStore.forEach((v) => {
                v.isActive = false;
              });
            }
          }),
        })),
        find: jest.fn(() => {
          const chain: any = {
            sort: () => ({
              select: () => ({
                lean: () => ({
                  exec: jest.fn(async () =>
                    [...versionStore].sort((a, b) => b.versionNumber - a.versionNumber),
                  ),
                }),
              }),
            }),
          };
          return chain;
        }),
      };

      const service = new MethodologyService(
        { countDocuments: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(1) }) } as any,
        {} as any,
        { countDocuments: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(1) }) } as any,
        {} as any,
        {} as any,
        benchmarkModel,
        versionModel,
      );

      const imported = await service.importBenchmarks(
        {
          targetGroup: 'it',
          mode: 'replace',
          benchmarks: [
            {
              name: 'Linear (2019)',
              group: 'it',
              categoryTag: 'B2B SaaS & Productivity',
              dims: { problem: 23, market: 21, readiness: 13, monetization: 17, founder: 15 },
              notes: 'Invite-only waitlist with engineering teams',
            },
          ],
        },
        { email: 'admin@ideaevidence.com', name: 'Admin' },
      );

      expect(imported.nonItCount).toBe(1);
      expect(imported.itCount).toBe(1);
      expect(presetStore.some((b) => b.slug === 'starbucks_early')).toBe(true);
      expect(presetStore.some((b) => b.name === 'Linear (2019)')).toBe(true);
      expect(presetStore.some((b) => b.slug === 'airbnb')).toBe(false);
      expect(imported.version.versionNumber).toBe(2);

      const restored = await service.restoreBenchmarkVersion(1, {
        email: 'admin@ideaevidence.com',
        name: 'Admin',
      });
      expect(restored.version.versionNumber).toBe(3);
      expect(presetStore.some((b) => b.slug === 'airbnb')).toBe(true);
      expect(presetStore.some((b) => b.slug === 'starbucks_early')).toBe(true);
    });
  });
});
