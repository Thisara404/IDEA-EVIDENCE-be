# AGENTS.md — IdeaEvidence Backend (NestJS + MongoDB)

This file provides essential context, architectural rules, and verification commands for developers and AI coding agents working in `/backend`.

---

## 1. Tech Stack & Directory Layout

- **Framework**: NestJS 10 (TypeScript, CommonJS)
- **Database**: MongoDB via `@nestjs/mongoose` (Mongoose 8)
- **Auth**: Passport JWT (`JwtAuthGuard`, `JwtStrategy`) + Google OAuth 2.0 ID token verification
- **AI**: Google Gemini REST API (`GEMINI_API_KEY`, `GEMINI_MODEL=gemini-2.5-flash`) with deterministic fallback in `AiService`
- **API Prefix**: `/api/v1` (configured in `src/main.ts`)
- **Port**: `4000` (default)

### Key Directories
- `src/schemas/` — 16 Mongoose schemas exported via `src/schemas/index.ts`
- `src/common/` — `JwtAuthGuard` and `@CurrentUser()` decorator (`RequestUser`)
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

## 3. Environment Variables (`backend/.env`)

- `PORT=4000`
- `MONGODB_URI` — MongoDB connection string
- `JWT_SECRET` / `JWT_REFRESH_SECRET`
- `FRONTEND_URL=http://localhost:3000`
- `GOOGLE_CLIENT_ID` — Optional in local dev; verifies Google OAuth `idToken` audience when set
- `GEMINI_API_KEY` / `GEMINI_MODEL` — Optional; falls back to deterministic coach when empty
- `RESEND_API_KEY` / `SENDGRID_API_KEY` / `EMAIL_FROM` / `DROP_OFF_THRESHOLD_MINUTES` — Drop-off reminder emails (logs to `EmailNotificationLog` when keys are empty)

---

## 4. Required Verification Commands

Before finishing any backend change, always run:
```bash
npm test
npm run build
```
All Jest tests in `src/validation-rules.spec.ts` must pass and `nest build` must exit with code `0`.
