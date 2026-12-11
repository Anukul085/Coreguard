import type { AlarmInput, CoreGuardEngine } from './engine.ts';
import type { ScenarioId } from './types.ts';

export interface ScenarioMetadata {
  id: ScenarioId;
  name: string;
  subtitle: string;
  severity: 'CRITICAL' | 'MAJOR';
  expectedAlarmBurstCount: number;
}

export const SCENARIOS: ScenarioMetadata[] = [
  {
    id: 'upf_n4_storm',
    name: 'UPF N4/PFCP Link Storm',
    subtitle: 'Primary UPF heartbeat timeout triggers 19 cascading 5G core alarms',
    severity: 'CRITICAL',
    expectedAlarmBurstCount: 19,
  },
  {
    id: 'ip_pool_exhaustion',
    name: 'PGW UE IP Pool Exhaustion',
    subtitle: '99% CGNAT IPv4 pool usage blocks new 4G PDN attach requests',
    severity: 'CRITICAL',
    expectedAlarmBurstCount: 13,
  },
  {
    id: 'sctp_flap',
    name: 'S1-MME SCTP Flap',
    subtitle: 'Recurring transport flap between eNB & MME triggers paging timeouts',
    severity: 'MAJOR',
    expectedAlarmBurstCount: 12,
  },
  {
    id: 'dra_congestion',
    name: 'DRA Diameter Gx Congestion',
    subtitle: 'Signaling queue overflow causes Gx CCR-I policy timeouts on PGW/PCF',
    severity: 'MAJOR',
    expectedAlarmBurstCount: 11,
  },
];

function buildScenarioAlarms(scenarioId: ScenarioId): AlarmInput[] {
  switch (scenarioId) {
    case 'upf_n4_storm': {
      const symptoms: AlarmInput[] = [];
      for (let i = 0; i < 6; i++) {
        symptoms.push({
          nodeId: 'smf-01',
          alarmCode: i === 0 ? 'SMF_PFCP_ASSOCIATION_LOST' : 'SMF_PDU_SESSION_DROP',
          severity: 'CRITICAL',
          iface: 'N4/PFCP',
          causeCode: 'PFCP_CAUSE_NO_RESPONSE',
          summary: `PDU Session establishment failed on N4 peer upf-01 (batch #${i + 1})`,
        });
        symptoms.push({
          nodeId: 'amf-01',
          alarmCode: 'AMF_PDU_SETUP_FAIL',
          severity: 'MAJOR',
          iface: 'N11/SBI',
          causeCode: '5GSM_CAUSE_38_NET_FAILURE',
          summary: `N11 SMContext creation rejected by SMF-Core-01 (batch #${i + 1})`,
        });
        symptoms.push({
          nodeId: 'gnb-metro-01',
          alarmCode: 'RAN_N3_GTPU_ERROR_INDICATION',
          severity: 'MAJOR',
          iface: 'N3/GTP-U',
          causeCode: 'GTPU_PATH_FAILURE',
          summary: `GTP-U Echo timeout toward UPF-Edge-01 N3 tunnel (batch #${i + 1})`,
        });
      }
      return [
        {
          nodeId: 'upf-01',
          alarmCode: 'UPF_N4_PFCP_HEARTBEAT_TIMEOUT',
          severity: 'CRITICAL',
          iface: 'N4/PFCP',
          causeCode: 'PFCP_HEARTBEAT_TIMEOUT',
          summary: 'N4 PFCP Heartbeat Request timed out on UPF-Edge-01 (3 consecutive retries failed)',
        },
        ...symptoms,
      ];
    }

    case 'ip_pool_exhaustion': {
      const symptoms: AlarmInput[] = [];
      for (let i = 0; i < 6; i++) {
        symptoms.push({
          nodeId: 'sgw-01',
          alarmCode: 'SGW_CREATE_SESSION_REJECT_NO_ADDR',
          severity: 'CRITICAL',
          iface: 'S5-S8/GTP-C',
          causeCode: 'GTP_CAUSE_73_NO_RESOURCES',
          summary: `S5 Create Session Response rejected: no UE IPv4 available (batch #${i + 1})`,
        });
        symptoms.push({
          nodeId: 'mme-01',
          alarmCode: 'MME_PDN_CONNECTIVITY_FAIL',
          severity: 'MAJOR',
          iface: 'S11/GTP-C',
          causeCode: 'ESM_CAUSE_27_MISSING_OR_UNKNOWN_APN',
          summary: `PDN connectivity request failed during IP allocation (batch #${i + 1})`,
        });
      }
      return [
        {
          nodeId: 'pgw-01',
          alarmCode: 'PGW_IP_POOL_EXHAUSTED',
          severity: 'CRITICAL',
          iface: 'S5-S8/GTP-C',
          causeCode: 'IPAM_POOL_FULL_99PCT',
          summary: 'UE-IPV4-POOL-A utilization reached 99.4% on PGW-Core-01',
        },
        ...symptoms,
      ];
    }

    case 'sctp_flap': {
      const alarms: AlarmInput[] = [];
      for (let i = 0; i < 4; i++) {
        alarms.push({
          nodeId: 'mme-01',
          alarmCode: 'MME_S1_SCTP_ASSOCIATION_FLAP',
          severity: 'MAJOR',
          iface: 'S1-MME/SCTP',
          causeCode: 'SCTP_ABORT_T1_EXPIRED',
          summary: `S1-MME SCTP association to eNB-Metro-01 flapped DOWN->UP (transition #${i + 1})`,
        });
        alarms.push({
          nodeId: 'enb-metro-01',
          alarmCode: 'RAN_S1_SETUP_RETRY',
          severity: 'MINOR',
          iface: 'S1-MME/SCTP',
          causeCode: 'S1AP_TRANSPORT_RESET',
          summary: `eNB-Metro-01 retrying S1SetupRequest after SCTP reset (#${i + 1})`,
        });
        alarms.push({
          nodeId: 'enb-metro-01',
          alarmCode: 'RAN_PAGING_TIMEOUT',
          severity: 'MAJOR',
          iface: 'S1-MME/SCTP',
          causeCode: 'PAGING_DROP',
          summary: `Elevated paging drop rate during S1 signaling flap (#${i + 1})`,
        });
      }
      return alarms;
    }

    case 'dra_congestion': {
      const symptoms: AlarmInput[] = [];
      for (let i = 0; i < 5; i++) {
        symptoms.push({
          nodeId: 'pgw-01',
          alarmCode: 'PGW_GX_CCR_TIMEOUT',
          severity: 'MAJOR',
          iface: 'Gx/Diameter',
          causeCode: 'DIAMETER_TOO_BUSY_3004',
          summary: `Gx CCR-Initial timeout toward DRA-Signaling-01 (batch #${i + 1})`,
        });
        symptoms.push({
          nodeId: 'pcf-01',
          alarmCode: 'PCF_POLICY_AUTH_TIMEOUT',
          severity: 'MAJOR',
          iface: 'Gx/Diameter',
          causeCode: 'DIAMETER_UNABLE_TO_DELIVER_3002',
          summary: `Policy authorization latency > 1500ms on DRA peer (batch #${i + 1})`,
        });
      }
      return [
        {
          nodeId: 'dra-01',
          alarmCode: 'DRA_DIAMETER_PEER_CONGESTION',
          severity: 'MAJOR',
          iface: 'Gx/Diameter',
          causeCode: 'DIAMETER_QUEUE_94PCT',
          summary: 'DRA-Signaling-01 Gx ingress queue depth exceeded 90% threshold (4,820 msg/s)',
        },
        ...symptoms,
      ];
    }
  }
}

export async function runSimulationScenario(
  engine: CoreGuardEngine,
  scenarioId: ScenarioId,
  intervalMs = 65,
): Promise<{ scenarioId: ScenarioId; alarmsEmitted: number }> {
  const alarms = buildScenarioAlarms(scenarioId);
  for (let i = 0; i < alarms.length; i++) {
    engine.ingestAlarm(alarms[i]);
    if (intervalMs > 0 && i < alarms.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
  return { scenarioId, alarmsEmitted: alarms.length };
}
