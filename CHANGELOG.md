# Changelog — IdeaEvidence Backend

All notable changes to the NestJS backend (`/backend`) are documented in this file.

## [0.4.0] - 2026-12-05 — Coach Agent: Gemini Tool Calling, Approval Cards & Agent-Facing Fixes

### Added
- **Coach agent (`src/modules/chat/agent/`)**: the chat coach is now a Gemini function-calling agent.
  - `GeminiClient`: REST `generateContent` with `systemInstruction`, `tools`, `toolConfig` (AUTO/NONE), `x-goog-api-key`, 30s timeout, one retry on 429/500/503. It echoes model turns verbatim, keeping `thoughtSignature` and call `id`.
  - `CoachAgentService`: tool loop of at most 6 steps and 8 calls per step, then a forced text answer. History is the last 16 messages with roles alternating and card outcomes noted. Markdown is stripped.
  - `CoachToolsService`, with 13 tools, all scoped to the signed-in founder:
    - Read tools: `list_workspaces`, `get_workspace_overview`, `list_hypotheses`, `list_experiments`, `list_evidence`, `get_scorecard`, `evaluate_hypothesis`.
    - Propose tools: `propose_hypothesis`, `propose_experiment`, `propose_brief_update`, `propose_evidence`, `draft_outreach_script`, `propose_idea_assessment`.
    - Propose tools only create approval cards, capped at 4 per reply. Nothing is written until the founder applies a card.
  - `buildCoachSystemPrompt`: CLARITY-X context, non-negotiable evidence rules, a mode guide (Challenge / Script / Synthesize), and a snapshot of the attached workspace.
- **Server-side card apply**: `POST /chat/threads/:threadId/messages/:messageId/cards/:cardId/apply`.
  - Executes the card from its stored payload; the client never sends a payload.
  - Re-checks workspace ownership and runs through the normal services, so BR-01/02, US-07 and FR-019 still apply.
  - Claims the card atomically, so concurrent clicks apply it only once.
  - Releases the claim if the write fails. Returns `{ thread, result }`.
- **Evidence grounding**: `propose_evidence` must quote the founder's own chat messages verbatim (min 12 chars); `external_research` needs a source reference. The agent cannot invent evidence.
- **Messages**: `ChatThread` messages now store `cards[]` (with `id`, `payload`, `applied`, `appliedAt`, `result`), `toolTrace[]` and `provider` (`gemini` | `deterministic_fallback`). The legacy single `card` still works through card id `legacy`.
- **Telemetry**: every reply writes an `AIInteraction` record (`taskType: coach_agent`) with model, steps, tokens and tools used.
- **`AdminGuard`** (`src/common/admin.guard.ts`).
- **Tests**: `src/validation-rules.spec.ts` now has 28 tests, adding coverage for:
  - the agent loop and its step budget
  - tool scoping, evidence grounding and the proposal cap
  - apply-once, the concurrent claim and revert on failure
  - fallback to the deterministic coach
  - foreign hypothesis IDs, evaluate ownership, the admin guard and scorecard defaults

### Changed
- **Workspace context in chat**: the coach only sees the workspace attached to the thread; there is no silent fallback to the active or first workspace.
  - `mentionProjectId: null` detaches the workspace.
  - Attaching a workspace the user does not own returns 404.
  - New threads with no workspace start in idea discovery.
- **Fallback**: if `GEMINI_API_KEY` is missing or Gemini fails, the deterministic coach answers with `provider: deterministic_fallback`.
- **Scorecard defaults**: all 20 parameters now start `verified: false`, so verified points come only from evidence (BR-01). Added `getClarityVerdict()`.
- **Admin-only global content**: `PUT /methodology/frameworks/:key`, `PUT /methodology/experiment-templates/:slug` and `POST /onboarding/import-questions` now need `role: admin`. Without this, any user could change content that is fed into every user's agent prompt.

### Fixed
- `POST /projects/:projectId/evidence` rejects hypothesis IDs that are invalid or belong to another workspace.
- `POST/PATCH /projects/:projectId/experiments` rejects invalid or foreign hypothesis IDs. Validation now runs before the FR-019 audit write, so a rejected update leaves no stray audit event.
- `GET /projects/:projectId/evidence/evaluate/:hypothesisId` now checks workspace ownership and that the hypothesis belongs to the project.

### Removed
- `PATCH /chat/threads/:threadId/cards/:messageId/apply`, replaced by the POST route above.

### Notes
- Projects created before this release keep their stored scorecards, which may still mark parameters `verified: true`. No migration was run.

---

## [0.3.0] - 2026-12-03 — Obsidian Prism: Persisted AI Chat, Survey Enhancements & 100% Scorecard

### Added
- **Persisted AI Discovery Chat (`ChatModule`)**:
  - Added `ChatThread` schema and `ChatService` / `ChatController` (`/chat/threads`, `/chat/threads/:id`, `/chat/threads/:id/messages`, `/chat/threads/:id/cards/:messageId/apply`) with interactive `survey`, `risks`, and `evidence_tip` assistant cards and Gemini/deterministic fallback.
- **100% Validation Scorecard (`ProjectsModule` & `DecisionsModule`)**:
  - Added `scorecard` parameter storage on `IdeaProject` and `PATCH /projects/:projectId/scorecard` endpoint across 5 pillars and 20 weighted parameters (`totalPercent`, `verifiedPercent`, `selfAssessedPercent` always tallying to `100%`).
  - Added `computeProjectScorecard` into `ProjectsService.listProjects` (`metrics.scorePercent`) and `DecisionsService.getProjectDashboard` (`scorecard`), plus automatic Readiness auto-boost in `EvidenceService.createEvidence` when verified real-world evidence is logged.
- **Adaptive Onboarding Upgrades (`OnboardingModule`)**:
  - Added `POST /onboarding/reset`, `POST /onboarding/custom-scenarios`, and deterministic `generateSystemWorkspaceName` helper for new idea workspaces.
- **Tests**:
  - Expanded `src/validation-rules.spec.ts` to 15 passing Jest tests covering `ChatService`, system workspace naming, 100% scorecard math, and parameter persistence.

---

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
