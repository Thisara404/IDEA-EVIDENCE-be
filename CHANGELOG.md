# Changelog — IdeaEvidence Backend

All notable changes to the NestJS backend (`/backend`) are documented in this file.

## [0.2.0] - 2026-11-28 — Phase 2: Google OAuth, Adaptive Survey & Drop-Off Email Engine

### Added
- **Google OAuth 2.0 (`AuthModule`)**:
  - Added `POST /api/v1/auth/google` verifying Google `idToken` against Google `tokeninfo` and `GOOGLE_CLIENT_ID`, with local dev fallback.
  - Extended `User` schema with `authProvider`, `googleId`, `avatarUrl`, and `currentProcessStage`.
- **Gamified Adaptive Branching Survey (`OnboardingModule`)**:
  - Added `OnboardingSurvey` schema tracking `currentQuestionId`, `visitedNodeHistory`, `completionPercentage`, `isMinimizedToCorner`, `lastActiveAt`, and `dropOffEmailStatus`.
  - Created `ADAPTIVE_SURVEY_NODES` decision tree with dynamic branching (e.g., `prototype_or_mvp` -> `prototype_maturity` -> `active_user_count` -> `early_user_relationship` vs. `just_an_idea` -> `problem_mechanism`) and placeholder interpolation (`{{ideaTopic}}`, `{{targetCustomer}}`).
  - Added endpoints: `GET /onboarding/state`, `POST /onboarding/start-from-chat`, `POST /onboarding/answer`, `POST /onboarding/back`, `PATCH /onboarding/minimize`, `POST /onboarding/import-questions`.
  - Completing the survey auto-creates an `IdeaProject`, `IdeaBrief`, 3 DFV `Hypothesis` records, and `FrameworkRecommendation` entries.
- **Mid-Process Drop-Off Email Engine (`NotificationsModule`)**:
  - Added `EmailNotificationLog` schema and `DropoffEmailService` background interval scanner.
  - Integrated Resend (`RESEND_API_KEY`) and SendGrid (`SENDGRID_API_KEY`) HTTP APIs with MongoDB outbox fallback.
  - Added `GET /notifications/dropoff-tracker` and `POST /notifications/trigger-dropoff-check`.
- **Tests**:
  - Expanded `src/validation-rules.spec.ts` to 12 passing tests covering adaptive survey branching, corner minimization, and drop-off email dispatch.

---

## [0.1.0] - 2026-11-28 — Release 1 MVP: Core Validation Platform

### Added
- **14 Core Mongoose Schemas**: `User`, `FounderProfile`, `IdeaProject`, `IdeaBrief`, `Hypothesis`, `Framework`, `FrameworkRecommendation`, `ExperimentTemplate`, `Experiment`, `ExperimentResult`, `Evidence`, `ValidationDecision`, `AIInteraction`, `AuditEvent`.
- **8 Domain Modules**:
  - `AuthModule`: JWT registration/login and `Beginner` / `Advanced` profile mode switching (`FR-001`, `FR-002`).
  - `ProjectsModule`: Ownership isolation (`NFR-001`, `NFR-002`), brief versioning, cascading delete (`US-12`).
  - `AiModule`: Gemini REST adapter + deterministic coach fallback (`NFR-005`) for clarification, synthesis, experiment drafting, and evidence analysis (`BR-03`).
  - `HypothesesModule`: DFV classification, `Impact × Uncertainty` risk scoring, and `BR-01`/`BR-02` `supported` status guard.
  - `MethodologyModule`: Seeded 5 curated frameworks and 5 experiment templates; hybrid recommendation engine and versioned admin upserts (`NFR-012`).
  - `ExperimentsModule`: 5-template planner (`US-07`) and post-execution criteria audit logging (`FR-019`).
  - `EvidenceModule`: Provenance verification (`BR-02`) and missing/contradicting/conflicting evaluation (`FR-018`, `BR-04`, `BR-08`).
  - `DecisionsModule`: Learning-progress dashboard (`FR-023`), system vs. founder decision separation (`BR-05`), and validation summary report (`FR-025`).
