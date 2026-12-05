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
  getClarityVerdict,
} from './modules/projects/scorecard-defaults';
import { AuthService } from './modules/auth/auth.service';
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
});
