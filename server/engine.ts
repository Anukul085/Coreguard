import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { findRunbookForAlarm } from './runbooks.ts';
import { CoreGuardStore } from './store.ts';
import { CAUSAL_CORRELATION_RULES, createInitialLinks, createInitialNodes } from './topology.ts';
import type {
  AlarmSeverity,
  AuditEntry,
  AutomationMode,
  EngineStats,
  Incident,
  InterfaceName,
  NetworkLink,
  NetworkNode,
  RawAlarm,
  RemediationExecution,
  RunbookStepResult,
  SystemSnapshot,
} from './types.ts';

export interface EngineOptions {
  dbPath?: string;
  stepDelayMs?: number;
  correlationWindowMs?: number;
  cooldownMs?: number;
  maxAutoActionsPerWindow?: number;
  circuitWindowMs?: number;
}

export interface AlarmInput {
  nodeId: string;
  alarmCode: string;
  severity: AlarmSeverity;
  iface: InterfaceName;
  causeCode?: string;
  summary: string;
  details?: string;
  timestamp?: string;
}

export class CoreGuardEngine extends EventEmitter {
  private nodes: NetworkNode[];
  private links: NetworkLink[];
  private incidents: Incident[] = [];
  private alarms: RawAlarm[] = [];
  private auditLog: AuditEntry[] = [];
  private store: CoreGuardStore;

  private automationMode: AutomationMode = 'AUTO_HEAL';
  private circuitBreakerTripped = false;
  private autoActionTimestamps: number[] = [];
  private lastRemediationByKey = new Map<string, number>();
  private fingerprintHistory = new Map<string, number[]>();
  private incidentRecurrenceCounts = new Map<string, number>();
  private activeExecutions = new Set<string>();

  private readonly stepDelayMs: number;
  private readonly correlationWindowMs: number;
  private readonly postResolveSymptomGraceMs: number;
  private readonly cooldownMs: number;
  private readonly maxAutoActionsPerWindow: number;
  private readonly circuitWindowMs: number;

  constructor(options: EngineOptions = {}) {
    super();
    this.nodes = createInitialNodes();
    this.links = createInitialLinks();
    this.store = new CoreGuardStore(options.dbPath);

    this.stepDelayMs = options.stepDelayMs ?? 350;
    this.correlationWindowMs = options.correlationWindowMs ?? 5 * 60 * 1000;
    this.postResolveSymptomGraceMs = 15 * 1000;
    this.cooldownMs = options.cooldownMs ?? 12 * 1000;
    this.maxAutoActionsPerWindow = options.maxAutoActionsPerWindow ?? 6;
    this.circuitWindowMs = options.circuitWindowMs ?? 60 * 1000;

    // Hydrate persisted state if using file-backed SQLite
    this.incidents = this.store.loadRecentIncidents(50);
    this.alarms = this.store.loadRecentAlarms(150);
    this.auditLog = this.store.loadRecentAudit(100);

    if (this.auditLog.length === 0) {
      this.recordAudit(
        'system',
        'ENGINE_STARTED',
        'coreguard',
        'CoreGuard correlation & auto-remediation engine initialized in AUTO_HEAL mode.',
        'info',
      );
    }
  }

  getSnapshot(): SystemSnapshot {
    return {
      nodes: structuredClone(this.nodes),
      links: structuredClone(this.links),
      incidents: structuredClone(this.incidents),
      recentAlarms: structuredClone(this.alarms.slice(0, 80)),
      auditLog: structuredClone(this.auditLog.slice(0, 60)),
      stats: this.getStats(),
    };
  }

  getStats(): EngineStats {
    const totalAlarmsIngested = this.alarms.length;
    const suppressedAlarms = this.alarms.filter((a) => a.suppressedByRoot).length;
    const noiseReductionPct =
      totalAlarmsIngested > 0 ? Math.round((suppressedAlarms / totalAlarmsIngested) * 100) : 0;

    const resolvedIncidents = this.incidents.filter((i) => i.status === 'RESOLVED');
    const autoResolvedCount = resolvedIncidents.filter(
      (i) => i.execution?.mode === 'AUTO_HEAL' && i.execution.status === 'VERIFIED_SUCCESS',
    ).length;
    const escalatedCount = this.incidents.filter((i) => i.status === 'ESCALATED').length;
    const recurringPatternsDetected = this.incidents.filter(
      (i) => i.isRecurring || i.flapDetected,
    ).length;

    const mttrs = resolvedIncidents
      .map((i) => i.mttrSeconds)
      .filter((v): v is number => typeof v === 'number');
    const avgMttrSeconds =
      mttrs.length > 0 ? Math.round(mttrs.reduce((acc, v) => acc + v, 0) / mttrs.length) : 0;

    const now = Date.now();
    this.autoActionTimestamps = this.autoActionTimestamps.filter(
      (t) => now - t < this.circuitWindowMs,
    );

    return {
      totalAlarmsIngested,
      suppressedAlarms,
      noiseReductionPct,
      totalIncidents: this.incidents.length,
      autoResolvedCount,
      escalatedCount,
      recurringPatternsDetected,
      avgMttrSeconds,
      manualBaselineMttrSeconds: 1680, // 28 min manual NOC baseline
      automationMode: this.automationMode,
      circuitBreakerTripped: this.circuitBreakerTripped,
      recentAutoActionsInWindow: this.autoActionTimestamps.length,
      maxAutoActionsPerWindow: this.maxAutoActionsPerWindow,
    };
  }

  setAutomationMode(mode: AutomationMode): void {
    this.automationMode = mode;
    this.recordAudit(
      'operator',
      'MODE_CHANGED',
      'engine',
      `Automation policy switched to ${mode}.`,
      'info',
    );
    this.emitUpdate();
  }

  resetCircuitBreaker(): void {
    this.circuitBreakerTripped = false;
    this.autoActionTimestamps = [];
    this.recordAudit(
      'operator',
      'CIRCUIT_BREAKER_RESET',
      'engine',
      'Automation circuit breaker manually reset by operator.',
      'success',
    );
    this.emitUpdate();
  }

  resetTopologyAndState(): void {
    this.nodes = createInitialNodes();
    this.links = createInitialLinks();
    this.incidents = [];
    this.alarms = [];
    this.auditLog = [];
    this.circuitBreakerTripped = false;
    this.autoActionTimestamps = [];
    this.lastRemediationByKey.clear();
    this.fingerprintHistory.clear();
    this.incidentRecurrenceCounts.clear();
    this.activeExecutions.clear();
    this.store.clearAll();
    this.recordAudit(
      'operator',
      'LAB_RESET',
      'coreguard',
      'Reset packet core topology to healthy baseline and cleared incident history.',
      'info',
    );
    this.emitUpdate();
  }

  ingestAlarm(input: AlarmInput): { alarm: RawAlarm; incident: Incident; suppressed: boolean } {
    const timestamp = input.timestamp ?? new Date().toISOString();
    const eventMs = Date.parse(timestamp) || Date.now();
    const fingerprint = `${input.nodeId}::${input.alarmCode}`;

    const alarm: RawAlarm = {
      id: `alm-${randomUUID().slice(0, 8)}`,
      timestamp,
      nodeId: input.nodeId,
      alarmCode: input.alarmCode,
      severity: input.severity,
      iface: input.iface,
      causeCode: input.causeCode,
      summary: input.summary,
      details: input.details,
      fingerprint,
    };

    // Track sliding-window occurrences for flap detection
    const history = this.fingerprintHistory.get(fingerprint) ?? [];
    history.push(eventMs);
    const recentHistory = history.filter((t) => eventMs - t <= 180_000);
    this.fingerprintHistory.set(fingerprint, recentHistory);
    const flapDetected = recentHistory.length >= 3;

    // Try correlating with an existing open/active (or just-resolved) incident
    const correlated = this.findCorrelatedIncident(alarm, eventMs);

    if (!correlated || correlated.status !== 'RESOLVED') {
      this.applyAlarmImpactToTopology(alarm);
    }

    if (correlated) {
      alarm.correlatedIncidentId = correlated.id;
      alarm.suppressedByRoot = true;

      if (!correlated.suppressedAlarmIds.includes(alarm.id)) {
        correlated.suppressedAlarmIds.push(alarm.id);
      }
      if (!correlated.impactedNodeIds.includes(alarm.nodeId)) {
        correlated.impactedNodeIds.push(alarm.nodeId);
      }
      correlated.totalAlarmCount += 1;
      correlated.updatedAt = timestamp;
      if (
        flapDetected &&
        alarm.nodeId === correlated.rootNodeId &&
        alarm.alarmCode === correlated.rootAlarmCode
      ) {
        correlated.flapDetected = true;
        correlated.isRecurring = true;
      }

      this.alarms.unshift(alarm);
      this.store.saveAlarm(alarm);
      this.store.saveIncident(correlated);
      this.emitUpdate();

      return { alarm, incident: correlated, suppressed: true };
    }

    // Create a brand new root-cause incident
    const prevRecurrence = this.incidentRecurrenceCounts.get(fingerprint) ?? 0;
    const recurrenceCount = prevRecurrence + 1;
    this.incidentRecurrenceCounts.set(fingerprint, recurrenceCount);

    const isRecurring = recurrenceCount >= 2 || flapDetected;
    const rule = CAUSAL_CORRELATION_RULES.find((r) =>
      r.rootAlarmCodes.includes(alarm.alarmCode),
    );
    const runbook = findRunbookForAlarm(alarm.alarmCode);

    const incident: Incident = {
      id: `INC-${String(this.incidents.length + 101)}`,
      createdAt: timestamp,
      updatedAt: timestamp,
      title: rule ? rule.titleTemplate : `${alarm.nodeId}: ${alarm.summary}`,
      rootNodeId: alarm.nodeId,
      rootAlarmCode: alarm.alarmCode,
      rootAlarmId: alarm.id,
      severity: alarm.severity,
      status: 'OPEN',
      impactedNodeIds: [alarm.nodeId],
      suppressedAlarmIds: [],
      totalAlarmCount: 1,
      isRecurring,
      recurrenceCount,
      flapDetected,
      matchedRunbookId: runbook?.id,
      recommendedAction: runbook?.recommendedAction ?? 'Escalate to Packet Core Tier-2 On-Call',
    };

    alarm.correlatedIncidentId = incident.id;
    alarm.suppressedByRoot = false;

    this.alarms.unshift(alarm);
    this.incidents.unshift(incident);
    this.store.saveAlarm(alarm);
    this.store.saveIncident(incident);

    this.recordAudit(
      'correlator',
      'INCIDENT_OPENED',
      incident.id,
      `${incident.id} opened for ${alarm.nodeId} (${alarm.alarmCode})${
        isRecurring ? ` [RECURRING #${recurrenceCount}]` : ''
      }.`,
      alarm.severity === 'CRITICAL' ? 'error' : 'warn',
    );

    this.evaluateAutomationPolicy(incident);
    this.emitUpdate();

    return { alarm, incident, suppressed: false };
  }

  private findCorrelatedIncident(alarm: RawAlarm, eventMs: number): Incident | undefined {
    for (const inc of this.incidents) {
      const incTime = Date.parse(inc.createdAt) || eventMs;
      if (eventMs - incTime > this.correlationWindowMs) {
        continue;
      }

      if (inc.status !== 'RESOLVED') {
        // 1. Duplicate/burst alarm on same root node & code
        if (inc.rootNodeId === alarm.nodeId && inc.rootAlarmCode === alarm.alarmCode) {
          return inc;
        }

        // 2. Causal downstream symptom match
        const matchingRule = CAUSAL_CORRELATION_RULES.find(
          (rule) =>
            rule.rootAlarmCodes.includes(inc.rootAlarmCode) &&
            rule.symptomAlarmCodes.includes(alarm.alarmCode),
        );
        if (matchingRule) {
          return inc;
        }
      } else if (inc.resolvedAt) {
        // Suppress trailing downstream storm echoes arriving right after auto-resolution
        const resolvedMs = Date.parse(inc.resolvedAt) || eventMs;
        if (eventMs - resolvedMs <= this.postResolveSymptomGraceMs) {
          const trailingSymptomRule = CAUSAL_CORRELATION_RULES.find(
            (rule) =>
              rule.rootAlarmCodes.includes(inc.rootAlarmCode) &&
              rule.symptomAlarmCodes.includes(alarm.alarmCode),
          );
          if (trailingSymptomRule) {
            return inc;
          }
        }
      }
    }

    return undefined;
  }

  private applyAlarmImpactToTopology(alarm: RawAlarm): void {
    const node = this.nodes.find((n) => n.id === alarm.nodeId);
    if (node) {
      if (alarm.severity === 'CRITICAL') {
        node.status = 'critical';
        node.metrics.attachSuccessRate = Math.min(node.metrics.attachSuccessRate, 62.4);
        node.metrics.packetLossPct = Math.max(node.metrics.packetLossPct, 18.5);
        node.metrics.latencyMs = Math.max(node.metrics.latencyMs, 145);
      } else if (alarm.severity === 'MAJOR' && node.status !== 'critical') {
        node.status = 'degraded';
        node.metrics.attachSuccessRate = Math.min(node.metrics.attachSuccessRate, 84.0);
        node.metrics.packetLossPct = Math.max(node.metrics.packetLossPct, 4.2);
        node.metrics.latencyMs = Math.max(node.metrics.latencyMs, 58);
      }

      if (alarm.alarmCode.includes('IP_POOL')) {
        node.metrics.ipPoolUsedPct = 99;
      }
      if (alarm.alarmCode.includes('CONGESTION') || alarm.alarmCode.includes('OVERFLOW')) {
        node.metrics.cpuPct = Math.max(node.metrics.cpuPct, 92);
      }
    }

    for (const link of this.links) {
      const touchesNode = link.source === alarm.nodeId || link.target === alarm.nodeId;
      if (touchesNode && link.iface === alarm.iface) {
        link.status = alarm.severity === 'CRITICAL' ? 'down' : 'degraded';
      }
    }
  }

  private evaluateAutomationPolicy(incident: Incident): void {
    const runbook = incident.matchedRunbookId ? findRunbookForAlarm(incident.rootAlarmCode) : undefined;
    if (!runbook) {
      incident.status = 'ESCALATED';
      this.store.saveIncident(incident);
      this.recordAudit(
        'policy',
        'NO_RUNBOOK_ESCALATED',
        incident.id,
        `No automated runbook matched ${incident.rootAlarmCode}; escalated to human on-call.`,
        'warn',
      );
      return;
    }

    const now = Date.now();
    this.autoActionTimestamps = this.autoActionTimestamps.filter(
      (t) => now - t < this.circuitWindowMs,
    );

    if (this.automationMode === 'AUTO_HEAL' && this.autoActionTimestamps.length >= this.maxAutoActionsPerWindow) {
      this.circuitBreakerTripped = true;
      incident.status = 'AWAITING_APPROVAL';
      this.preparePendingExecution(incident, runbook.id, runbook.name, 'APPROVAL_REQUIRED');
      this.recordAudit(
        'guardrail',
        'CIRCUIT_BREAKER_TRIPPED',
        incident.id,
        `Safety circuit breaker tripped (${this.maxAutoActionsPerWindow} auto-actions in window). Switched ${incident.id} to manual approval.`,
        'error',
      );
      return;
    }

    const cooldownKey = `${incident.rootNodeId}::${runbook.id}`;
    const lastRun = this.lastRemediationByKey.get(cooldownKey);
    if (this.automationMode === 'AUTO_HEAL' && lastRun && now - lastRun < this.cooldownMs) {
      incident.status = 'AWAITING_APPROVAL';
      this.preparePendingExecution(incident, runbook.id, runbook.name, 'APPROVAL_REQUIRED');
      this.recordAudit(
        'guardrail',
        'COOLDOWN_GUARD',
        incident.id,
        `Cooldown guard active for ${runbook.id} on ${incident.rootNodeId}; awaiting operator approval.`,
        'warn',
      );
      return;
    }

    if (this.automationMode === 'APPROVAL_REQUIRED') {
      incident.status = 'AWAITING_APPROVAL';
      this.preparePendingExecution(incident, runbook.id, runbook.name, 'APPROVAL_REQUIRED');
      this.recordAudit(
        'policy',
        'APPROVAL_REQUESTED',
        incident.id,
        `Runbook "${runbook.name}" queued for human approval on ${incident.id}.`,
        'info',
      );
      return;
    }

    // AUTO_HEAL or DRY_RUN
    void this.executeRunbook(incident.id, this.automationMode, 'auto-policy');
  }

  private preparePendingExecution(
    incident: Incident,
    runbookId: string,
    runbookName: string,
    mode: AutomationMode,
  ): void {
    const runbook = findRunbookForAlarm(incident.rootAlarmCode);
    const steps: RunbookStepResult[] = (runbook?.steps ?? []).map((s, idx) => ({
      stepIndex: idx,
      title: s.title,
      command: s.command,
      status: 'pending',
      output: '',
      durationMs: 0,
    }));

    incident.execution = {
      id: `exec-${randomUUID().slice(0, 8)}`,
      incidentId: incident.id,
      runbookId,
      runbookName,
      mode,
      status: 'PENDING_APPROVAL',
      startedAt: new Date().toISOString(),
      preCheckSummary: `Root node ${incident.rootNodeId} impacted (${incident.totalAlarmCount} correlated alarms).`,
      steps,
    };
    this.store.saveIncident(incident);
  }

  async approveAndExecute(incidentId: string, approvedBy = 'noc-engineer'): Promise<Incident | undefined> {
    const incident = this.incidents.find((i) => i.id === incidentId);
    if (!incident || incident.status === 'RESOLVED') {
      return incident;
    }
    this.recordAudit(
      approvedBy,
      'REMEDIATION_APPROVED',
      incident.id,
      `Operator ${approvedBy} approved remediation for ${incident.id}.`,
      'info',
    );
    return this.executeRunbook(incidentId, 'AUTO_HEAL', approvedBy);
  }

  async executeRunbook(
    incidentId: string,
    mode: AutomationMode = 'AUTO_HEAL',
    actor = 'auto-policy',
  ): Promise<Incident | undefined> {
    const incident = this.incidents.find((i) => i.id === incidentId);
    if (!incident || this.activeExecutions.has(incidentId)) {
      return incident;
    }

    const runbook = findRunbookForAlarm(incident.rootAlarmCode);
    if (!runbook) {
      return incident;
    }

    this.activeExecutions.add(incidentId);
    if (mode === 'AUTO_HEAL' && actor === 'auto-policy') {
      this.autoActionTimestamps.push(Date.now());
      this.lastRemediationByKey.set(`${incident.rootNodeId}::${runbook.id}`, Date.now());
    }

    const rootNode = this.nodes.find((n) => n.id === incident.rootNodeId);
    const standbyNode = rootNode?.standbyNodeId
      ? this.nodes.find((n) => n.id === rootNode.standbyNodeId)
      : undefined;

    const steps: RunbookStepResult[] = runbook.steps.map((s, idx) => ({
      stepIndex: idx,
      title: s.title,
      command: s.command,
      status: 'pending',
      output: '',
      durationMs: 0,
    }));

    const execution: RemediationExecution = {
      id: incident.execution?.id ?? `exec-${randomUUID().slice(0, 8)}`,
      incidentId: incident.id,
      runbookId: runbook.id,
      runbookName: runbook.name,
      mode,
      status: 'RUNNING',
      startedAt: new Date().toISOString(),
      approvedBy: actor === 'auto-policy' ? undefined : actor,
      preCheckSummary: `Node ${incident.rootNodeId} status=${rootNode?.status ?? 'degraded'}, correlated alarms=${incident.totalAlarmCount}.`,
      steps,
    };

    incident.execution = execution;
    incident.status = 'REMEDIATING';
    incident.updatedAt = new Date().toISOString();
    this.store.saveIncident(incident);
    this.emitUpdate();

    this.recordAudit(
      actor,
      mode === 'DRY_RUN' ? 'DRY_RUN_STARTED' : 'REMEDIATION_STARTED',
      incident.id,
      `Executing runbook "${runbook.name}" (${mode}) for ${incident.id}.`,
      'info',
    );

    try {
      // Yield one microtask so synchronous burst ingestion completes correlation before final state flip
      await Promise.resolve();

      for (let idx = 0; idx < runbook.steps.length; idx++) {
        const spec = runbook.steps[idx];
        steps[idx].status = 'running';
        this.emitUpdate();

        const delay = this.stepDelayMs > 0 ? spec.simulatedDurationMs : 0;
        if (delay > 0) {
          await new Promise((resolve) => setTimeout(resolve, delay));
        }

        if (mode === 'DRY_RUN') {
          steps[idx].status = 'skipped';
          steps[idx].output = `[DRY-RUN] Would run: ${spec.command}`;
          steps[idx].durationMs = delay;
        } else {
          steps[idx].status = 'success';
          steps[idx].output = rootNode
            ? spec.buildOutput(rootNode, standbyNode)
            : 'Executed against target node.';
          steps[idx].durationMs = delay;
        }

        incident.updatedAt = new Date().toISOString();
        this.store.saveIncident(incident);
        this.emitUpdate();
      }

      if (mode === 'DRY_RUN') {
        execution.status = 'DRY_RUN_COMPLETE';
        execution.completedAt = new Date().toISOString();
        execution.postCheckSummary =
          'Dry-run completed safely. No production node state was modified.';
        incident.status = 'AWAITING_APPROVAL';
        this.store.saveIncident(incident);
        this.recordAudit(
          actor,
          'DRY_RUN_COMPLETED',
          incident.id,
          `Dry-run finished for ${incident.id}; ready for live approval.`,
          'info',
        );
        this.emitUpdate();
        return incident;
      }

      incident.status = 'VERIFYING';
      this.emitUpdate();

      const recovery = runbook.applyRecovery(this.nodes, incident.rootNodeId);
      for (const link of this.links) {
        if (recovery.recoveredLinkIfaces.includes(link.iface) || link.status !== 'up') {
          link.status = 'up';
        }
      }

      const resolvedAt = new Date().toISOString();
      const createdMs = Date.parse(incident.createdAt) || Date.now();
      const resolvedMs = Date.parse(resolvedAt) || Date.now();
      const mttrSeconds = Math.max(1, Math.round((resolvedMs - createdMs) / 1000));

      execution.status = 'VERIFIED_SUCCESS';
      execution.completedAt = resolvedAt;
      execution.postCheckSummary = recovery.summary;

      incident.status = 'RESOLVED';
      incident.resolvedAt = resolvedAt;
      incident.updatedAt = resolvedAt;
      incident.mttrSeconds = mttrSeconds;
      this.store.saveIncident(incident);

      this.recordAudit(
        actor,
        'INCIDENT_RESOLVED',
        incident.id,
        `${incident.id} auto-resolved & KPI-verified in ${mttrSeconds}s: ${recovery.summary}`,
        'success',
      );
      this.emitUpdate();
      return incident;
    } finally {
      this.activeExecutions.delete(incidentId);
    }
  }

  generatePostmortemMarkdown(incidentId: string): string | undefined {
    const inc = this.incidents.find((i) => i.id === incidentId);
    if (!inc) return undefined;

    const suppressedCount = inc.suppressedAlarmIds.length;
    const stepsMd = (inc.execution?.steps ?? [])
      .map(
        (s, idx) =>
          `${idx + 1}. **${s.title}** (\`${s.status}\`)\n   - Command: \`${s.command}\`\n   - Output: ${s.output || 'N/A'}`,
      )
      .join('\n');

    return `# Postmortem Report: ${inc.id}

- **Title:** ${inc.title}
- **Root Node:** \`${inc.rootNodeId}\`
- **Root Alarm Code:** \`${inc.rootAlarmCode}\`
- **Severity:** ${inc.severity}
- **Status:** ${inc.status}
- **Created:** ${inc.createdAt}
- **Resolved:** ${inc.resolvedAt ?? 'In Progress'}
- **Time to Remediate (MTTR):** ${inc.mttrSeconds !== undefined ? `${inc.mttrSeconds}s` : 'Pending'} (vs ~28m manual NOC baseline)

## Alarm Correlation & Noise Reduction
- **Total Alarms Triggered:** ${inc.totalAlarmCount}
- **Downstream Alarms Correlated & Suppressed:** ${suppressedCount}
- **Impacted Nodes:** ${inc.impactedNodeIds.join(', ')}
- **Recurring / Flap Pattern:** ${inc.isRecurring ? `Yes (occurrence #${inc.recurrenceCount}${inc.flapDetected ? ', rapid flapping detected' : ''})` : 'No'}

## Automated Remediation (${inc.execution?.runbookName ?? 'None'})
- **Mode:** ${inc.execution?.mode ?? 'N/A'}
- **Verification Summary:** ${inc.execution?.postCheckSummary ?? 'Pending'}

### Execution Steps
${stepsMd || '_No automated steps executed._'}
`;
  }

  toPrometheusMetrics(): string {
    const stats = this.getStats();
    const lines = [
      '# HELP coreguard_alarms_ingested_total Total telecom alarms ingested',
      '# TYPE coreguard_alarms_ingested_total counter',
      `coreguard_alarms_ingested_total ${stats.totalAlarmsIngested}`,
      '# HELP coreguard_alarms_suppressed_total Downstream alarms suppressed by causal correlation',
      '# TYPE coreguard_alarms_suppressed_total counter',
      `coreguard_alarms_suppressed_total ${stats.suppressedAlarms}`,
      '# HELP coreguard_noise_reduction_ratio Percentage of alarm noise suppressed',
      '# TYPE coreguard_noise_reduction_ratio gauge',
      `coreguard_noise_reduction_ratio ${stats.noiseReductionPct}`,
      '# HELP coreguard_incidents_total Total correlated root-cause incidents',
      '# TYPE coreguard_incidents_total counter',
      `coreguard_incidents_total ${stats.totalIncidents}`,
      '# HELP coreguard_incidents_auto_resolved_total Incidents automatically remediated and KPI-verified',
      '# TYPE coreguard_incidents_auto_resolved_total counter',
      `coreguard_incidents_auto_resolved_total ${stats.autoResolvedCount}`,
      '# HELP coreguard_mttr_seconds Average automated mean time to resolve in seconds',
      '# TYPE coreguard_mttr_seconds gauge',
      `coreguard_mttr_seconds ${stats.avgMttrSeconds}`,
      '# HELP coreguard_circuit_breaker_tripped Whether the safety circuit breaker is currently tripped (1=yes)',
      '# TYPE coreguard_circuit_breaker_tripped gauge',
      `coreguard_circuit_breaker_tripped ${stats.circuitBreakerTripped ? 1 : 0}`,
    ];
    return lines.join('\n') + '\n';
  }

  private recordAudit(
    actor: string,
    action: string,
    targetId: string,
    message: string,
    level: AuditEntry['level'],
  ): void {
    const entry: AuditEntry = {
      id: `aud-${randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      actor,
      action,
      targetId,
      message,
      level,
    };
    this.auditLog.unshift(entry);
    this.store.saveAudit(entry);
  }

  private emitUpdate(): void {
    this.emit('update', this.getSnapshot());
  }

  close(): void {
    this.store.close();
  }
}
