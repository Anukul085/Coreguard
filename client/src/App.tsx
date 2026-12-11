import { useEffect, useState } from 'react';
import { AlertTriangle, RotateCcw, Shield, Zap } from 'lucide-react';
import { AlarmFeed } from './components/AlarmFeed.tsx';
import { IncidentPanel } from './components/IncidentPanel.tsx';
import { KpiHeader } from './components/KpiHeader.tsx';
import { PostmortemModal } from './components/PostmortemModal.tsx';
import { TopologyMap } from './components/TopologyMap.tsx';
import type { AutomationMode, ScenarioId, ScenarioMetadata, SystemSnapshot } from './types.ts';

const SCENARIOS: ScenarioMetadata[] = [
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

export default function App() {
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [simulatingId, setSimulatingId] = useState<ScenarioId | null>(null);
  const [postmortem, setPostmortem] = useState<{ id: string; markdown: string } | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/snapshot')
      .then((res) => res.json())
      .then((data: SystemSnapshot) => {
        if (active) setSnapshot(data);
      })
      .catch(() => {});

    const events = new EventSource('/api/events');
    events.onopen = () => {
      if (active) setConnected(true);
    };
    events.onmessage = (evt) => {
      try {
        const next = JSON.parse(evt.data) as SystemSnapshot;
        if (active) {
          setSnapshot(next);
          setConnected(true);
        }
      } catch {
        // ignore malformed heartbeat
      }
    };
    events.onerror = () => {
      if (active) setConnected(false);
    };

    return () => {
      active = false;
      events.close();
    };
  }, []);

  const handleModeChange = async (mode: AutomationMode) => {
    await fetch('/api/settings/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    });
  };

  const handleSimulate = async (scenarioId: ScenarioId) => {
    setSimulatingId(scenarioId);
    try {
      await fetch(`/api/simulate/${scenarioId}`, { method: 'POST' });
    } finally {
      setSimulatingId(null);
    }
  };

  const handleApprove = async (incidentId: string) => {
    await fetch(`/api/incidents/${incidentId}/approve`, { method: 'POST' });
  };

  const handleDryRun = async (incidentId: string) => {
    await fetch(`/api/incidents/${incidentId}/dry-run`, { method: 'POST' });
  };

  const handleOpenPostmortem = async (incidentId: string) => {
    const res = await fetch(`/api/incidents/${incidentId}/postmortem`);
    if (res.ok) {
      const markdown = await res.text();
      setPostmortem({ id: incidentId, markdown });
    }
  };

  const handleResetLab = async () => {
    await fetch('/api/reset', { method: 'POST' });
  };

  const handleResetBreaker = async () => {
    await fetch('/api/settings/circuit-breaker/reset', { method: 'POST' });
  };

  if (!snapshot) {
    return (
      <div className="app-shell">
        <div className="card">Connecting to CoreGuard NOC Engine…</div>
      </div>
    );
  }

  const { stats } = snapshot;

  return (
    <div className="app-shell">
      <header className="top-header">
        <div className="brand-group">
          <div className="brand-icon">
            <Shield size={21} />
          </div>
          <div>
            <h1 className="brand-title">
              CoreGuard
              <span className={`live-pill ${connected ? '' : 'offline'}`}>
                <span className="live-dot" />
                {connected ? 'LIVE STREAM' : 'RECONNECTING'}
              </span>
            </h1>
            <p className="brand-sub">
              4G/5G Packet Core Alarm Correlation, Flap Detection &amp; Policy-Driven Auto-Remediation
            </p>
          </div>
        </div>

        <div className="header-controls">
          <div className="mode-switch" role="group" aria-label="Automation Policy Mode">
            {(['AUTO_HEAL', 'APPROVAL_REQUIRED', 'DRY_RUN'] as AutomationMode[]).map((mode) => (
              <button
                key={mode}
                className={`mode-btn ${stats.automationMode === mode ? 'active' : ''}`}
                onClick={() => handleModeChange(mode)}
              >
                {mode === 'AUTO_HEAL'
                  ? 'Auto-Heal'
                  : mode === 'APPROVAL_REQUIRED'
                    ? 'Approval Gate'
                    : 'Dry-Run'}
              </button>
            ))}
          </div>

          {stats.circuitBreakerTripped && (
            <button className="btn btn-danger" onClick={handleResetBreaker}>
              <AlertTriangle size={14} />
              Reset Circuit Breaker
            </button>
          )}

          <button className="btn" onClick={handleResetLab}>
            <RotateCcw size={14} />
            Reset Lab
          </button>
        </div>
      </header>

      <KpiHeader stats={stats} />

      <section className="sim-bar" aria-label="Fault Injection Simulator">
        <div className="sim-header">
          <h2 className="section-title">
            <Zap size={16} color="#fbbf24" />
            1-Click Telecom Outage Simulator
          </h2>
          <span style={{ fontSize: 12, color: '#8b9bb4' }}>
            Trigger realistic packet core failures to test storm suppression &amp; automated runbooks
          </span>
        </div>

        <div className="sim-grid">
          {SCENARIOS.map((sc) => (
            <button
              key={sc.id}
              className="sim-card"
              disabled={simulatingId !== null}
              onClick={() => handleSimulate(sc.id)}
            >
              <div className="sim-card-top">
                <span>{sc.name}</span>
                <span className={`badge ${sc.severity === 'CRITICAL' ? 'badge-critical' : 'badge-major'}`}>
                  {sc.expectedAlarmBurstCount} alarms
                </span>
              </div>
              <div className="sim-card-sub">{sc.subtitle}</div>
            </button>
          ))}
        </div>
      </section>

      <main className="main-grid">
        <div className="col-stack">
          <TopologyMap nodes={snapshot.nodes} links={snapshot.links} />
          <AlarmFeed alarms={snapshot.recentAlarms} auditLog={snapshot.auditLog} />
        </div>

        <div className="col-stack">
          <IncidentPanel
            incidents={snapshot.incidents}
            onApprove={handleApprove}
            onDryRun={handleDryRun}
            onOpenPostmortem={handleOpenPostmortem}
          />
        </div>
      </main>

      {postmortem && (
        <PostmortemModal
          incidentId={postmortem.id}
          markdown={postmortem.markdown}
          onClose={() => setPostmortem(null)}
        />
      )}
    </div>
  );
}
