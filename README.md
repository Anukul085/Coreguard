# CoreGuard — Packet Core Alarm Correlation & Auto-Remediation Engine

**CoreGuard** is an automated Network Operations (NOC) correlation and self-healing workbench designed for **4G EPC & 5G Core** environments (`AMF`, `SMF`, `UPF`, `MME`, `SGW`, `PGW`, `PCF`, `DRA`).

It solves three real-world telecom operations problems:
1. **Alarm Storm Suppression:** Correlates cascading downstream interface failures (e.g., an `N4/PFCP` heartbeat timeout on `UPF-01` spawning 18+ `SMF`, `AMF`, and `gNB` alarms) into **one actionable root-cause incident** (>90% noise reduction).
2. **Recurring & Flapping Issue Detection:** Tracks alarm fingerprints in a sliding time window to flag recurring incidents and rapid transport flaps (e.g., `S1-MME/SCTP` flapping).
3. **Policy-Driven Automated Remediation with Safety Guardrails:** Executes automated MOP runbooks with **Auto-Heal**, **Human Approval Gate**, or **Dry-Run** modes, cooldown windows, a **circuit breaker** against runaway remediation loops, post-action KPI verification, and automated Markdown postmortem generation.

---

## Architecture

```
Raw Telecom Alarms (POST /api/alarms or Built-in Fault Simulator)
        │
        ▼
┌───────────────────────────────────────────────────────────┐
│ CoreGuard Correlation & Policy Engine (server/engine.ts)  │
│  • Causal Topology Correlation (N2/N3/N4/S1/S5/Gx rules)  │
│  • Sliding-Window Flap & Recurrence Detector              │
│  • Safety Guardrails (Cooldown + Circuit Breaker)         │
│  • Automated Runbook Executor + KPI Verification          │
└───────────┬───────────────────────────────┬───────────────┘
            │                               │
            ▼                               ▼
   SQLite Audit & State            Real-Time SSE Stream + /metrics
   (node:sqlite)                   (React + SVG Topology Dashboard)
```

---

## Quick Start

```bash
npm install
npm run build
npm start
```

Then open **http://localhost:3001** in your browser.

For hot-reload development:
```bash
# Terminal 1 (Backend API + SSE on :3001)
npm run dev

# Terminal 2 (Vite Frontend on :5173)
npm run dev:client
```

Run tests & typecheck:
```bash
npx tsc --noEmit
npm test
```

---

## Built-In Fault Scenarios (Demo Mode)
1. **UPF N4/PFCP Link Storm** — Simulates primary UPF heartbeat failure causing 19 cascading 5G core alarms; auto-drains `UPF-Edge-01` and shifts sessions to standby `UPF-Edge-02`.
2. **PGW UE IP Pool Exhaustion** — Simulates 99% IPv4 CGNAT pool exhaustion; reclaims stale leases and activates overflow `/20` pool without dropping active users.
3. **S1-MME SCTP Flap** — Simulates recurring SCTP association transitions; triggers flap detection and switches primary SCTP transport path.
4. **DRA Diameter Gx Congestion** — Simulates Diameter Gx queue overflow; rebalances routing weights to spillover peer and restores CCA latency.

---

## API & Observability Endpoints
- `GET /api/snapshot` — Full topology, incidents, alarms, and KPI stats
- `GET /api/events` — Server-Sent Events (SSE) live stream
- `POST /api/alarms` — Ingest external structured alarms
- `POST /api/simulate/:scenarioId` — Trigger one of the 4 fault scenarios
- `POST /api/incidents/:id/approve` — Approve queued remediation
- `GET /api/incidents/:id/postmortem` — Export incident postmortem as Markdown
- `GET /metrics` — Prometheus-compatible metrics (`/metrics`)
