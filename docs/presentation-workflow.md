# Judge presentation — redraw this on paper

One sheet = **pipeline**. Second sheet = **LLM**. Third = **tests + live API demos**.

---

## Sheet 1 — End-to-end R1→R6 workflow (draw left → right)

```text
┌─────────────┐   ┌─────────────┐   ┌──────────────┐   ┌─────────────┐
│  TELEMETRY  │──▶│  R1 SLO     │──▶│  DETECT      │──▶│  INCIDENT   │
│  Fixture A–H│   │  SLI/Burn/  │   │  ANOMALY     │   │  OPENED     │
│  or Live    │   │  Budget     │   │              │   │             │
└─────────────┘   └─────────────┘   └──────────────┘   └──────┬──────┘
                                                              │
        ┌─────────────────────────────────────────────────────┘
        ▼
┌──────────────┐   ┌──────────────┐   ┌─────────────┐   ┌──────────────┐
│ R2 INVESTIGATE│──▶│ R3 BLAST +   │──▶│ R4 PROPOSE  │──▶│ R4 SAFETY    │
│ Evidence + AI │   │ SEVERITY     │   │ Ladder plan │   │ CoR guards   │
│ (LLM propose) │   │              │   │             │   │ ALLOW/HOLD/  │
│ Human review  │   │              │   │             │   │ REFUSE       │
└──────────────┘   └──────────────┘   └─────────────┘   └──────┬───────┘
                                                               │
                    ┌──────────────┐   ┌─────────────┐         │
                    │ HUMAN        │◀──│ If HOLD     │◀────────┤
                    │ APPROVE      │   │ need human  │         │
                    └──────┬───────┘   └─────────────┘         │
                           │                                   │
                           ▼                                   ▼
                    ┌──────────────┐                    If REFUSE
                    │ R5 EXECUTE   │                    → ESCALATE
                    │ Command +    │                    (GitOps)
                    │ Outbox/Worker│
                    └──────┬───────┘
                           ▼
                    ┌──────────────┐   ┌─────────────┐
                    │ R6 VERIFY    │──▶│ HUMAN CLOSE │
                    │ PASSED?      │   │ only if     │
                    │ FAILED→ESC.  │   │ VERIFYING + │
                    └──────────────┘   │ PASSED      │
                                       └─────────────┘
```

**Say to judges (30 sec):**  
“AI only investigates and proposes. Deterministic engines compute SLO, blast, severity, and safety. Humans approve, execute is gated, close requires verified recovery.”

### State machine (draw as boxes with arrows)

```text
DETECTED → INVESTIGATING → ATTRIBUTED/NEEDS_REVIEW → PLANNING
    → AWAITING_APPROVAL → EXECUTING → VERIFYING → RESOLVED
                              │              │
                              └─ ESCALATED ◀─┘ (refuse / failed verify)
```

---

## Sheet 2 — LLM workflow (draw as vertical funnel)

```text
                    ┌─────────────────────┐
                    │ Evidence bundle     │
                    │ (metrics/logs/traces│
                    │  config IDs only)   │
                    └──────────┬──────────┘
                               ▼
                    ┌─────────────────────┐
                    │ Reasoning port      │
                    │ (Groq OR stub)      │
                    └──────────┬──────────┘
                         ┌─────┴─────┐
                         ▼           ▼
                   LLM JSON     Provider fail
                         │           │
                         ▼           ▼
                    Zod ACL     Fallback
                    schema      (no invent IDs)
                         │           │
                         └─────┬─────┘
                               ▼
                    ┌─────────────────────┐
                    │ Semantic validation │
                    │ • evidence IDs real?│
                    │ • service known?    │
                    │ • config match?     │
                    └──────────┬──────────┘
                         ┌─────┴─────┐
                         ▼           ▼
                    ATTRIBUTED   NEEDS_REVIEW
                         │           │
                         ▼           ▼
                    Continue     Human review
                    to blast     (correct/confirm)
```

**Say:** “Model never writes incident status. Hallucinated evidence IDs are rejected. Bad JSON → NEEDS_REVIEW.”

---

## Sheet 3 — Scenarios A–H (one line each)

| Letter | Theme | What you claim |
|--------|-------|----------------|
| A | Pool collapsed | Change object/field + pool signals → INTERNAL |
| B | Canary | Canary excluded; stable SLI; canary health separate |
| C | Mesh shed | `mesh_rejected` excluded; MESH_TRAFFIC_EVENT |
| D | Retries | Amplification ≠ attempts/failed |
| E | One pod | Blast scoped to pod; not whole service SEV-1 |
| F | Human change | Safety **HOLD** |
| G | Controllers | Safety **REFUSE** + escalate |
| H | Remediation fail | Verify FAILED → ESCALATED; close blocked |

---

## Presentation-critical tests (memorize these 12)

Run before demo: `cd backend && npm test`

| # | File / test name | What it proves (say this) |
|---|------------------|---------------------------|
| 1 | `r1-slo-engines` — canary exclusion + canary health | Canary does not pollute user SLI |
| 2 | `r1-slo-engines` — burn / insufficient history | We never invent 30-day history |
| 3 | `r2-reasoning-adapters` — malformed JSON → NEEDS_REVIEW | Bad LLM output cannot attribute |
| 4 | `r2-attribution-validation` — hallucinated evidence IDs | Fake evidence rejected |
| 5 | `r4-safety-guards` — gitops → REFUSE | Approval cannot bypass controller |
| 6 | `r4-safety-guards` — human change → HOLD | Recent human edit blocks auto-rollback |
| 7 | `r5-execution` — duplicate idempotency → safe replay | Concurrent/double-click safe |
| 8 | `r5-execution` — worker lease reclaim | Worker restart does not lose queue |
| 9 | `r6-verify-close` — premature close blocked | Cannot close without PASSED verify |
| 10 | `r6-recovery-verification` — no recovery if telemetry missing | Command success ≠ recovery |
| 11 | `scenarios-ah` A–H suite | Official themes evidence-driven |
| 12 | `architecture/*` isolation tests | Domain has no Express/pg/LLM |

Architecture one-liner: “Six architecture tests prove hexagonal boundaries.”

---

## Live API demos for judges (errors + happy path)

**Prep:** backend on `:3001`, login → copy Bearer token.

### 0) Login (Supabase — not Express)

```http
POST {{SUPABASE_URL}}/auth/v1/token?grant_type=password
apikey: {{PUBLISHABLE_KEY}}
Content-Type: application/json

{ "email": "YOUR_EMAIL", "password": "YOUR_PASSWORD" }
```

Use `access_token` as Bearer for all below.

---

### Demo A — Replay fixture + list incidents (happy)

```http
POST http://localhost:3001/api/telemetry/replay
Authorization: Bearer {{TOKEN}}
Content-Type: application/json

{ "scenarioCode": "A", "serviceId": "payments-api" }
```

Then:

```http
GET http://localhost:3001/api/incidents
Authorization: Bearer {{TOKEN}}
```

---

### Demo B — Burn rate **error** (missing evaluatedAt) → 400

```http
POST http://localhost:3001/api/slo/evaluate-burn-rate
Authorization: Bearer {{TOKEN}}
Content-Type: application/json

{
  "runId": "11111111-1111-4111-8111-111111111111",
  "sloConfigId": "22222222-2222-4222-8222-222222222222",
  "serviceId": "payments-api",
  "objective": 0.999,
  "exclusionRules": ["ACTIVE_CANARY","MESH_LOCAL_REJECTION","DUPLICATE_RETRY","OFF_EDGE_PATH"],
  "observations": [],
  "persist": false
}
```

**Expected:** error like `evaluatedAt must be ISO timestamp`.

**Fix live:** add `"evaluatedAt": "2026-01-01T01:00:00.000Z"` → 200.

---

### Demo C — Unauthorized close → 403/409

```http
POST http://localhost:3001/api/incidents/{{INCIDENT_ID}}/close
Authorization: Bearer {{TOKEN}}
Content-Type: application/json

{
  "verificationId": "00000000-0000-4000-8000-000000000000",
  "rationale": "looks fine",
  "budgetConsumedFailures": 1,
  "budgetConsumedPercent": 1,
  "budgetBasis": "REQUESTS"
}
```

**Expected:** refused — not VERIFYING and/or no PASSED verification.  
**Talking point:** “AI and operators cannot close without verified recovery.”

---

### Demo D — Missing fixture → FIXTURE_MISSING

```http
POST http://localhost:3001/api/telemetry/replay
Authorization: Bearer {{TOKEN}}
Content-Type: application/json

{ "scenarioCode": "Z_MISSING" }
```

**Expected:** does **not** invent data; reports missing fixture.

---

### Demo E — No auth → 401

```http
GET http://localhost:3001/api/directory/me
```

**Expected:** 401 Unauthorized.

---

### Demo F — Safety HOLD/REFUSE story (UI or API)

1. Replay F → investigate → propose → evaluate-safety → show **HOLD** (human change).  
2. Replay G / GitOps path → evaluate-safety / execute → show **REFUSE**.

If using API after you have an `actionId`:

```http
POST http://localhost:3001/api/remediation/evaluate-safety
Authorization: Bearer {{TOKEN}}
Content-Type: application/json

{ "actionId": "{{ACTION_ID}}" }
```

**Note:** server resolves changes; client cannot send `controllerOwned: false` to bypass.

---

### Demo G — Malformed burn / SLO objective (optional)

Call evaluate-sli with `"objective": 1.5` → domain validation error (objective must be in (0,1)).

---

## 3-minute talk track

1. **Pipeline sheet** — “Telemetry → R1 → detect → R2 AI → R3 → R4 safety → R5 outbox → R6 verify/close.”  
2. **LLM sheet** — “Propose only; Zod + semantic gate; fallback abstains.”  
3. **Live error** — burn without `evaluatedAt` (400), then fix; then close without verify (blocked); then missing fixture.  
4. **Tests** — point at architecture suite + safety REFUSE/HOLD + close blocked + A–H scenarios.  
5. **Close** — “R1–R6 MVP. R7–R17 not claimed. Humans stay in control.”
