# AGENTS.md — IdeaEvidence Backend (NestJS + MongoDB)

This file provides essential context, architectural rules, and verification commands for developers and AI coding agents working in `/backend`.

---

## 1. Tech Stack & Directory Layout

- **Framework**: NestJS 10 (TypeScript, CommonJS)
- **Database**: MongoDB via `@nestjs/mongoose` (Mongoose 8)
- **Auth**: Passport JWT (`JwtAuthGuard`, `JwtStrategy`) + Google OAuth 2.0 ID token verification
- **AI**: Google Gemini REST API (`GEMINI_API_KEY`, `GEMINI_MODEL=gemini-2.5-flash`) with deterministic fallback in `AiService`. The chat coach is a Gemini function-calling agent (see section 3).
- **API Prefix**: `/api/v1` (configured in `src/main.ts`)
- **Port**: `4000` (default)

### Key Directories
- `src/schemas/` — 16 Mongoose schemas exported via `src/schemas/index.ts`
- `src/common/` — `JwtAuthGuard`, `AdminGuard` (`role === 'admin'` from the JWT) and `@CurrentUser()` decorator (`RequestUser`)
- `src/modules/` — 10 domain modules:
  1. `auth` — Local JWT auth, Google OAuth (`POST /auth/google`), `FounderProfile` (`beginner | advanced`)
  2. `projects` — `IdeaProject` & `IdeaBrief` CRUD, ownership isolation, cascading delete
  3. `ai` — Clarification questions, brief synthesis, experiment drafting, evidence analysis
  4. `hypotheses` — Desirability/Feasibility/Viability (DFV) hypotheses, risk scoring (`Impact × Uncertainty`)
  5. `methodology` — Versioned `Framework` & `ExperimentTemplate` seeding, hybrid recommender, admin upserts
  6. `experiments` — 5-template experiment lifecycle (`draft -> ready -> in_progress -> completed`) & `FR-019` audit logging
  7. `evidence` — Provenance-tracked evidence & transparent evaluation rules
  8. `decisions` — Learning-progress dashboard, system recommendation vs. founder decision, summary report
  9. `onboarding` — Gamified adaptive branching survey (`ADAPTIVE_SURVEY_NODES`), corner-dock state, JSON import
  10. `notifications` — Background drop-off scanner (`DropoffEmailService`) + Resend / SendGrid / local outbox logging
  11. `chat` — Persisted coach threads plus the coach agent (`src/modules/chat/agent/`)

---

## 2. Non-Negotiable Business Rules (Enforce in Services)

1. **`BR-01` & `BR-02` (Evidence Over AI Opinion)**:
   - `ai_statement` and `founder_prediction` always persist with `isVerifiedEvidence: false` (`isOriginVerified()` in `src/schemas/evidence.schema.ts`).
   - `HypothesesService.updateHypothesis()` **must block** transitioning a hypothesis to `supported` unless at least 1 linked `Evidence` document has `isVerifiedEvidence: true`.
2. **`US-07` (Experiment Creation ≠ Validation)**:
   - Creating an experiment transitions linked `untested` hypotheses to `testing`, **never** `supported`.
3. **`FR-019` (Post-Execution Criteria Auditability)**:
   - Modifying `successCriteria` or `metrics` on an experiment whose status is `in_progress` or `completed` **must** set `criteriaModifiedAfterStart = true` and create an `AuditEvent`.
4. **`NFR-001` & `NFR-002` (Project Isolation)**:
   - Every project-scoped query/mutation must call `ProjectsService.verifyProjectOwnership(projectId, userId)` first.
5. **`BR-05` (Decision Separation)**:
   - `ValidationDecision` must store `systemRecommendation` and `outcome` (founder choice) separately.

---

## 3. Coach Agent (`src/modules/chat/agent/`)

- `gemini.client.ts`: REST `generateContent` with function calling.
  - Always push the model's `content` back unchanged before the `functionResponse` parts; `thoughtSignature` must survive.
  - Reply with `functionResponse { id, name, response }`.
- `coach-agent.service.ts`: the loop.
  - At most `MAX_TOOL_STEPS` (6) steps and 8 calls per step, then a forced `toolMode: 'NONE'` answer.
  - `ChatService.composeReply` falls back to the deterministic coach on any error or when there is no key.
- `coach-tools.service.ts`: tool declarations and execution.
- `coach-prompt.ts`: the system prompt.

### Rules for adding or changing tools
1. **Read tools** go through the domain services (which call `verifyProjectOwnership`). Return compact JSON.
   - Map `ForbiddenException` to "not found or not accessible" so the IDs of other users' workspaces are never confirmed.
2. **The agent never writes.** `propose_*` tools only push a card (with `payload.projectId`) onto `ctx.proposals`; respect `MAX_PROPOSALS_PER_TURN`.
   - Writes happen only in `ChatService.applyCard` → `executeCard`, from the stored payload and through the normal services, so BR-01/02, US-07, FR-019 and NFR-001 still apply.
   - To add a card type, update all of these: `ChatCardType`, `APPLICABLE_CARD_TYPES`, `executeCard`, and the frontend `APPLY_LABELS` in `ChatMessageBubble.tsx`.
3. **Apply is claimed atomically** in `setCardAppliedFlag`.
   - Put the guard in the query filter and check `matchedCount`. Never use `modifiedCount`: `timestamps: true` bumps `updatedAt`, so `modifiedCount` is always 1.
4. **Evidence comes only from the founder's words.**
   - `propose_evidence` needs a verbatim `founderQuote` from the founder's messages.
   - `external_research` needs a `sourceReference`.
   - Never let the model produce verified evidence from its own claims.
5. **Linked IDs** (hypotheses and similar) must be validated against the workspace. Return error messages that tell the model what to do next, so it does not keep retrying.
6. **Global content fed into prompts** (frameworks, templates, survey nodes) is writable only by admins (`AdminGuard`). Keep it that way: it reaches every user's agent.

### Idea story mode (chats with no workspace attached)
- `storyMode = !snapshot`. Only then are `record_idea_facts` and `score_idea_and_propose_workspace` offered, and the prompt switches to the interview (`storyModeContext` in `coach-prompt.ts`).
- Story facts and the CLARITY-X rubric live in `idea-story.ts`. The draft is persisted on `ChatThread.ideaDraft` through `ChatService.applyIdeaDraft`.
- **Facts come only from the founder.**
  - `mergeIdeaFacts` rejects placeholder values ("not mentioned", "unknown", "implied"); see `isPlaceholderFact`.
  - Without this, the checklist marks gaps as filled and the coach stops asking about them. This was seen live with Gemini.
- **Story scores are self-assessed.** `buildScoredIdea` requires all 20 parameters, clamps each to its maximum and sets `verified: false` on every parameter (BR-01/02).
- **One workspace per chat.** `ChatService.applyWorkspaceCard`:
  1. claims the card
  2. claims the thread on `'ideaDraft.projectId': null` with a pre-allocated ObjectId (check `matchedCount`)
  3. calls `OnboardingService.createWorkspaceFromChatStory`
  - If step 3 fails, release both claims.
  - Step 3 rolls back the project if the brief or hypotheses fail.

---

## 4. Environment Variables (`backend/.env`)

- `PORT=4000`
- `MONGODB_URI` — MongoDB connection string
- `JWT_SECRET` / `JWT_REFRESH_SECRET`
- `FRONTEND_URL=http://localhost:3000`
- `GOOGLE_CLIENT_ID` — Optional in local dev; verifies Google OAuth `idToken` audience when set
- `GEMINI_API_KEY` / `GEMINI_MODEL` — Optional; falls back to deterministic coach when empty
- `RESEND_API_KEY` / `SENDGRID_API_KEY` / `EMAIL_FROM` / `DROP_OFF_THRESHOLD_MINUTES` — Drop-off reminder emails (logs to `EmailNotificationLog` when keys are empty)

---

## 5. Required Verification Commands

Before finishing any backend change, always run:
```bash
npm test
npm run build
```
All Jest tests in `src/validation-rules.spec.ts` must pass and `nest build` must exit with code `0`.
