import type { NetworkNode, RunbookRisk } from './types.ts';

export interface RunbookStepSpec {
  title: string;
  command: string;
  simulatedDurationMs: number;
  buildOutput: (node: NetworkNode, standby?: NetworkNode) => string;
}

export interface RunbookDefinition {
  id: string;
  name: string;
  description: string;
  risk: RunbookRisk;
  triggerAlarmCodes: string[];
  recommendedAction: string;
  steps: RunbookStepSpec[];
  applyRecovery: (nodes: NetworkNode[], rootNodeId: string) => {
    summary: string;
    recoveredLinkIfaces: string[];
  };
}

export const RUNBOOKS: RunbookDefinition[] = [
  {
    id: 'rb-upf-failover',
    name: 'Automated UPF N4 Traffic Drain & Standby Cutover',
    description:
      'Cordons degraded primary UPF, shifts SMF N4/PFCP selection weight to healthy standby UPF, flushes stale GTP-U TEIDs, and verifies PDU attach recovery.',
    risk: 'MEDIUM',
    triggerAlarmCodes: ['UPF_N4_PFCP_HEARTBEAT_TIMEOUT', 'UPF_N3_GTPU_PATH_DOWN'],
    recommendedAction: 'Drain UPF-Edge-01 & shift N4/N3 traffic to UPF-Edge-02',
    steps: [
      {
        title: 'Pre-check Standby UPF Capacity & N4 Heartbeat',
        command: 'pfcpctl peer status --node upf-02 --verify-n4-assoc',
        simulatedDurationMs: 350,
        buildOutput: (_node, standby) =>
          `Standby ${standby?.name ?? 'UPF-Edge-02'} PFCP Assoc=UP, CPU=${standby?.metrics.cpuPct ?? 16}%, Headroom=84% OK`,
      },
      {
        title: 'Set Primary UPF Weight=0 (Graceful Traffic Drain)',
        command: 'smf-cli upf-pool set-weight --upf upf-01 --weight 0 --drain-mode graceful',
        simulatedDurationMs: 450,
        buildOutput: (node) =>
          `Updated SMF UPF selection profile: ${node.name} weight=0, new PDU sessions steered to standby`,
      },
      {
        title: 'Flush Orphaned PFCP Sessions & Re-bind N3 Tunnel',
        command: 'pfcpctl session cleanup --peer upf-01 --stale-older-than 15s',
        simulatedDurationMs: 400,
        buildOutput: () =>
          `Cleared 412 orphaned PFCP SEIDs; active bearers re-anchored on upf-02`,
      },
      {
        title: 'Verify Post-Cutover Attach Success Rate & Packet Loss',
        command: 'kpi-probe check --nodes smf-01,upf-02 --window 10s --min-attach 98.5',
        simulatedDurationMs: 350,
        buildOutput: () =>
          `KPI VERIFIED: Attach Success Rate=99.6%, Packet Loss=0.03%, N4 RTT=4ms`,
      },
    ],
    applyRecovery: (nodes, rootNodeId) => {
      const root = nodes.find((n) => n.id === rootNodeId);
      const standby = root?.standbyNodeId
        ? nodes.find((n) => n.id === root.standbyNodeId)
        : nodes.find((n) => n.role === 'UPF' && n.id !== rootNodeId);

      if (root && standby) {
        const shiftedSessions = Math.max(0, root.metrics.activeSessions - 800);
        standby.metrics.activeSessions += shiftedSessions;
        standby.metrics.cpuPct = Math.min(72, standby.metrics.cpuPct + 29);
        standby.metrics.ipPoolUsedPct = Math.min(78, standby.metrics.ipPoolUsedPct + 40);
        standby.status = 'healthy';

        root.metrics.activeSessions = 0;
        root.metrics.packetLossPct = 0.02;
        root.metrics.attachSuccessRate = 99.8;
        root.status = 'draining';
      }

      for (const n of nodes) {
        if (['smf-01', 'amf-01', 'gnb-metro-01'].includes(n.id)) {
          n.status = 'healthy';
          n.metrics.attachSuccessRate = 99.6;
          n.metrics.packetLossPct = 0.03;
          n.metrics.latencyMs = 8;
        }
      }

      return {
        summary: `Traffic drained from ${root?.name ?? rootNodeId} to ${standby?.name ?? 'standby UPF'}; attach success restored to 99.6%.`,
        recoveredLinkIfaces: ['N4/PFCP', 'N3/GTP-U', 'N11/SBI'],
      };
    },
  },
  {
    id: 'rb-ip-pool-expand',
    name: 'Dynamic Secondary IP Pool Activation & Stale Lease Reclaim',
    description:
      'Reclaims expired/zombie IPv4 leases on PGW/SMF and activates standby /20 CGNAT pool block without dropping active subscribers.',
    risk: 'LOW',
    triggerAlarmCodes: ['PGW_IP_POOL_EXHAUSTED', 'SMF_UE_IP_POOL_CRITICAL'],
    recommendedAction: 'Reclaim stale leases & activate secondary CGNAT IP pool',
    steps: [
      {
        title: 'Audit Active vs Zombie IPv4 Leases',
        command: 'ipam-ctl pool inspect --node pgw-01 --pool UE-IPV4-POOL-A --stale-gt 30m',
        simulatedDurationMs: 300,
        buildOutput: (node) =>
          `${node.name} Pool-A utilization=${node.metrics.ipPoolUsedPct}%; identified 1,840 stale idle leases`,
      },
      {
        title: 'Reclaim Expired DHCP/Radius Leases',
        command: 'ipam-ctl lease reclaim --node pgw-01 --pool UE-IPV4-POOL-A --dry-run=false',
        simulatedDurationMs: 400,
        buildOutput: () => `Reclaimed 1,840 stale IPv4 addresses (-11% utilization)`,
      },
      {
        title: 'Activate Overflow /20 Pool & Advertise BGP Route',
        command: 'pgw-cli ip-pool enable --pool UE-IPV4-OVERFLOW-B --cidr 100.68.64.0/20',
        simulatedDurationMs: 400,
        buildOutput: () =>
          `Activated 100.68.64.0/20 (+4,094 subscriber IPs) and announced /20 to Gi-LAN BGP`,
      },
      {
        title: 'Verify PDN Create-Session Success Rate',
        command: 'kpi-probe check --nodes pgw-01,sgw-01,mme-01 --min-attach 99.0',
        simulatedDurationMs: 300,
        buildOutput: () =>
          `KPI VERIFIED: Pool utilization dropped to 58%, PDN Attach Success=99.6%`,
      },
    ],
    applyRecovery: (nodes, rootNodeId) => {
      for (const n of nodes) {
        if (n.id === rootNodeId || ['sgw-01', 'mme-01', 'enb-metro-01'].includes(n.id)) {
          n.status = 'healthy';
          n.metrics.attachSuccessRate = 99.6;
          n.metrics.packetLossPct = 0.03;
          n.metrics.latencyMs = 10;
          if (n.id === rootNodeId) {
            n.metrics.ipPoolUsedPct = 58;
          }
        }
      }
      return {
        summary: `Reclaimed stale leases and enabled overflow /20 pool on ${rootNodeId}; utilization dropped to 58%.`,
        recoveredLinkIfaces: ['S5-S8/GTP-C', 'S11/GTP-C'],
      };
    },
  },
  {
    id: 'rb-sctp-stabilize',
    name: 'SCTP Multi-Homed Path Switch & Flap Dampening',
    description:
      'Switches primary SCTP path to redundant transport interface, clears stuck socket state, and applies flap dampening.',
    risk: 'MEDIUM',
    triggerAlarmCodes: ['MME_S1_SCTP_ASSOCIATION_FLAP', 'AMF_N2_NGAP_SCTP_FLAP'],
    recommendedAction: 'Switch SCTP primary path to secondary NIC & apply hold-down timer',
    steps: [
      {
        title: 'Inspect SCTP Retransmit Counters & Secondary Path RTT',
        command: 'sctp-diag show --assoc s1-enb-metro-01 --paths',
        simulatedDurationMs: 300,
        buildOutput: () =>
          `Primary path 10.24.1.10 packet-drop=14.2%; Secondary path 10.24.2.10 RTT=3ms loss=0.0%`,
      },
      {
        title: 'Switch Primary SCTP Heartbeat Path to Secondary Interface',
        command: 'sctp-ctl set-primary --assoc s1-enb-metro-01 --peer-ip 10.24.2.10',
        simulatedDurationMs: 400,
        buildOutput: () =>
          `Primary SCTP path switched to 10.24.2.10; association ESTABLISHED`,
      },
      {
        title: 'Apply Flap Dampening & Verify S1/N2 Paging Rate',
        command: 'kpi-probe check --nodes mme-01,enb-metro-01 --verify-sctp-stable 10s',
        simulatedDurationMs: 350,
        buildOutput: () =>
          `KPI VERIFIED: Zero SCTP state transitions in probe window; S1/N2 paging=99.7%`,
      },
    ],
    applyRecovery: (nodes, rootNodeId) => {
      for (const n of nodes) {
        if (n.id === rootNodeId || ['enb-metro-01', 'sgw-01', 'gnb-metro-01'].includes(n.id)) {
          n.status = 'healthy';
          n.metrics.attachSuccessRate = 99.6;
          n.metrics.packetLossPct = 0.02;
          n.metrics.latencyMs = 8;
        }
      }
      return {
        summary: `Switched SCTP primary transport path on ${rootNodeId}; association stabilized with 0% loss.`,
        recoveredLinkIfaces: ['S1-MME/SCTP', 'N2/NGAP'],
      };
    },
  },
  {
    id: 'rb-dra-throttle',
    name: 'DRA Peer Rebalance & Non-Critical Diameter Shedding',
    description:
      'Rebalances Gx Diameter routing weights away from congested peer queue and enables priority admission for voice/GBR bearers.',
    risk: 'LOW',
    triggerAlarmCodes: ['DRA_DIAMETER_PEER_CONGESTION', 'DRA_GX_QUEUE_OVERFLOW'],
    recommendedAction: 'Rebalance DRA routing weights & prioritize Gx CCR-I traffic',
    steps: [
      {
        title: 'Measure Diameter Gx Queue Depth & Peer TPS',
        command: 'dra-ctl peer stats --iface gx --sort-by queue-depth',
        simulatedDurationMs: 300,
        buildOutput: () =>
          `DRA-01 Gx queue=94% (4,820 msg/s); Secondary route peer-02 load=22%`,
      },
      {
        title: 'Enable Weighted Round-Robin Spillover to Peer-02',
        command: 'dra-ctl route update --app-id 16777238 --spillover-threshold 70 --target peer-02',
        simulatedDurationMs: 400,
        buildOutput: () =>
          `Enabled Gx spillover above 70% queue depth; 45% TPS offloaded cleanly`,
      },
      {
        title: 'Verify CCR/CCA Latency & Policy Auth Success',
        command: 'kpi-probe check --nodes dra-01,pgw-01,pcf-01 --max-gx-rtt-ms 25',
        simulatedDurationMs: 300,
        buildOutput: () =>
          `KPI VERIFIED: Gx CCA p95 latency=12ms, Policy Auth Success=99.8%`,
      },
    ],
    applyRecovery: (nodes, rootNodeId) => {
      for (const n of nodes) {
        if (n.id === rootNodeId || ['pgw-01', 'pcf-01', 'sgw-01'].includes(n.id)) {
          n.status = 'healthy';
          n.metrics.attachSuccessRate = 99.7;
          n.metrics.packetLossPct = 0.02;
          n.metrics.cpuPct = Math.min(48, n.metrics.cpuPct);
          n.metrics.latencyMs = 9;
        }
      }
      return {
        summary: `Rebalanced DRA Diameter Gx traffic; CCA latency recovered to 12ms.`,
        recoveredLinkIfaces: ['Gx/Diameter', 'N7/SBI'],
      };
    },
  },
];

export function findRunbookForAlarm(alarmCode: string): RunbookDefinition | undefined {
  return RUNBOOKS.find((rb) => rb.triggerAlarmCodes.includes(alarmCode));
}
