export type {
  AlarmSeverity,
  AuditEntry,
  AutomationMode,
  EngineStats,
  Incident,
  IncidentStatus,
  InterfaceName,
  NetworkLink,
  NetworkNode,
  NodeHealth,
  RawAlarm,
  RemediationExecution,
  RunbookStepResult,
  ScenarioId,
  SystemSnapshot,
} from '../../server/types.ts';

export interface ScenarioMetadata {
  id: 'upf_n4_storm' | 'ip_pool_exhaustion' | 'sctp_flap' | 'dra_congestion';
  name: string;
  subtitle: string;
  severity: 'CRITICAL' | 'MAJOR';
  expectedAlarmBurstCount: number;
}
