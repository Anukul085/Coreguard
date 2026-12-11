export type NodeRole =
  | 'RAN'
  | 'AMF'
  | 'SMF'
  | 'UPF'
  | 'MME'
  | 'SGW'
  | 'PGW'
  | 'DRA'
  | 'PCF'
  | 'UDM';

export type NodeHealth = 'healthy' | 'degraded' | 'critical' | 'draining';

export type AlarmSeverity = 'CRITICAL' | 'MAJOR' | 'MINOR' | 'WARNING' | 'CLEARED';

export type InterfaceName =
  | 'N2/NGAP'
  | 'N4/PFCP'
  | 'N3/GTP-U'
  | 'N6/SGi'
  | 'N7/SBI'
  | 'N11/SBI'
  | 'S1-MME/SCTP'
  | 'S11/GTP-C'
  | 'S5-S8/GTP-C'
  | 'Gx/Diameter';

export interface NetworkNode {
  id: string;
  name: string;
  role: NodeRole;
  region: string;
  generation: '5G' | '4G' | 'SHARED';
  status: NodeHealth;
  x: number;
  y: number;
  metrics: {
    activeSessions: number;
    attachSuccessRate: number; // percentage 0-100
    packetLossPct: number;
    cpuPct: number;
    ipPoolUsedPct: number;
    latencyMs: number;
  };
  standbyNodeId?: string;
}

export interface NetworkLink {
  id: string;
  source: string;
  target: string;
  iface: InterfaceName;
  status: 'up' | 'degraded' | 'down';
}

export interface RawAlarm {
  id: string;
  timestamp: string;
  nodeId: string;
  alarmCode: string;
  severity: AlarmSeverity;
  iface: InterfaceName;
  causeCode?: string;
  summary: string;
  details?: string;
  fingerprint: string;
  correlatedIncidentId?: string;
  suppressedByRoot?: boolean;
}

export type IncidentStatus =
  | 'OPEN'
  | 'AWAITING_APPROVAL'
  | 'REMEDIATING'
  | 'VERIFYING'
  | 'RESOLVED'
  | 'ESCALATED';

export type AutomationMode = 'AUTO_HEAL' | 'APPROVAL_REQUIRED' | 'DRY_RUN';

export type RunbookRisk = 'LOW' | 'MEDIUM' | 'HIGH';

export interface RunbookStepResult {
  stepIndex: number;
  title: string;
  command: string;
  status: 'pending' | 'running' | 'success' | 'failed' | 'skipped';
  output: string;
  durationMs: number;
}

export interface RemediationExecution {
  id: string;
  incidentId: string;
  runbookId: string;
  runbookName: string;
  mode: AutomationMode;
  status: 'PENDING_APPROVAL' | 'RUNNING' | 'VERIFIED_SUCCESS' | 'FAILED' | 'ROLLED_BACK' | 'DRY_RUN_COMPLETE';
  startedAt: string;
  completedAt?: string;
  approvedBy?: string;
  preCheckSummary: string;
  postCheckSummary?: string;
  steps: RunbookStepResult[];
}

export interface Incident {
  id: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  title: string;
  rootNodeId: string;
  rootAlarmCode: string;
  rootAlarmId: string;
  severity: AlarmSeverity;
  status: IncidentStatus;
  impactedNodeIds: string[];
  suppressedAlarmIds: string[];
  totalAlarmCount: number;
  isRecurring: boolean;
  recurrenceCount: number;
  flapDetected: boolean;
  matchedRunbookId?: string;
  recommendedAction: string;
  execution?: RemediationExecution;
  mttrSeconds?: number;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  targetId: string;
  message: string;
  level: 'info' | 'warn' | 'success' | 'error';
}

export interface EngineStats {
  totalAlarmsIngested: number;
  suppressedAlarms: number;
  noiseReductionPct: number;
  totalIncidents: number;
  autoResolvedCount: number;
  escalatedCount: number;
  recurringPatternsDetected: number;
  avgMttrSeconds: number;
  manualBaselineMttrSeconds: number;
  automationMode: AutomationMode;
  circuitBreakerTripped: boolean;
  recentAutoActionsInWindow: number;
  maxAutoActionsPerWindow: number;
}

export interface SystemSnapshot {
  nodes: NetworkNode[];
  links: NetworkLink[];
  incidents: Incident[];
  recentAlarms: RawAlarm[];
  auditLog: AuditEntry[];
  stats: EngineStats;
}

export type ScenarioId =
  | 'upf_n4_storm'
  | 'ip_pool_exhaustion'
  | 'sctp_flap'
  | 'dra_congestion';
