# SKILL.md — IdeaEvidence Backend Engineering Playbook

Use this skill guide when adding features, schemas, endpoints, or tests to `/backend`.

---

## Skill 1: Adding a Project-Scoped Endpoint Safely

Every endpoint under `/projects/:projectId/...` **must** enforce user isolation (`NFR-001`, `NFR-002`):

1. Protect the controller or route with `@UseGuards(JwtAuthGuard)`.
2. Inject `@CurrentUser() user: RequestUser` into the handler.
3. In the service method, call `await this.projectsService.verifyProjectOwnership(projectId, user.userId)` (or `getProjectDetails(projectId, user.userId)`) before reading or mutating any document.
4. Never trust a client-supplied `ownerId` or `userId`.

---

## Skill 2: Enforcing Validation Business Rules (`BR-01` – `BR-08`)

- **Adding a new `EvidenceOriginType`**:
  - Update `EvidenceOriginType` and `VERIFIED_EVIDENCE_ORIGINS` in `src/schemas/evidence.schema.ts`.
  - Keep `ai_statement` and `founder_prediction` excluded from `VERIFIED_EVIDENCE_ORIGINS` so `isOriginVerified()` always returns `false` for them.
- **Modifying Experiment Criteria**:
  - Any update to `successCriteria` or `metrics` when `experiment.status` is `in_progress` or `completed` must log an `AuditEvent` (`entityType: 'experiment'`, `action: 'post_execution_criteria_modified'`).

---

## Skill 3: Extending the Adaptive Onboarding Survey

- **Built-in Tree**: Edit `ADAPTIVE_SURVEY_NODES` in `src/modules/onboarding/onboarding-question-tree.data.ts`.
  - Every `SurveyQuestionNode` needs a unique `id`, `type` (`'question' | 'milestone'`), `phase`, `prompt`, `options` (numbered `1..4` with `nextNodeId`), and `defaultNextNodeId`.
  - Supported dynamic placeholders in `prompt`: `{{ideaTopic}}` and `{{targetCustomer}}`.
- **Runtime Import**: External research agent outputs can be loaded without a restart via `POST /api/v1/onboarding/import-questions` with `{ "nodes": [...] }`.

---

## Skill 4: Adding / Updating AI Coach Tasks

In `src/modules/ai/ai.service.ts`:
1. Always route LLM calls through `this.invokeJsonOrFallback<T>(prompt, fallbackFn)`.
2. Provide a complete, schema-matching `fallbackFn` so the endpoint works identically when `GEMINI_API_KEY` is unset or times out (`NFR-005`).
3. Log telemetry via `this.recordInteraction(...)` without logging sensitive raw idea descriptions in standard console logs (`NFR-013`).

---

## Skill 5: Verification Checklist

After any backend edit:
1. Add or update unit tests in `src/validation-rules.spec.ts`.
2. Run `npm test` (must pass 100%).
3. Run `npm run build` (must compile with 0 TypeScript errors).
4. Update `backend/CHANGELOG.md` under a new or unreleased section.
