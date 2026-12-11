import { Activity, Clock, Repeat, ShieldCheck } from 'lucide-react';
import type { EngineStats } from '../types.ts';

interface KpiHeaderProps {
  stats: EngineStats;
}

export function KpiHeader({ stats }: KpiHeaderProps) {
  const mttrDisplay =
    stats.avgMttrSeconds > 0 ? `${stats.avgMttrSeconds}s` : '—';

  return (
    <section className="kpi-grid" aria-label="Key Automation Metrics">
      <div className="kpi-card">
        <div className="kpi-label">
          <span>Alarm Noise Reduction</span>
          <Activity size={15} color="#38bdf8" />
        </div>
        <div className="kpi-value" style={{ color: '#38bdf8' }}>
          {stats.noiseReductionPct}%
        </div>
        <div className="kpi-sub">
          {stats.suppressedAlarms} of {stats.totalAlarmsIngested} raw alarms suppressed
        </div>
      </div>

      <div className="kpi-card">
        <div className="kpi-label">
          <span>Auto-Resolved Incidents</span>
          <ShieldCheck size={15} color="#10b981" />
        </div>
        <div className="kpi-value" style={{ color: '#10b981' }}>
          {stats.autoResolvedCount}{' '}
          <span style={{ fontSize: 15, color: '#8b9bb4', fontWeight: 500 }}>
            / {stats.totalIncidents}
          </span>
        </div>
        <div className="kpi-sub">
          KPI-verified recovery without manual MOP execution
        </div>
      </div>

      <div className="kpi-card">
        <div className="kpi-label">
          <span>Mean Time to Remediate</span>
          <Clock size={15} color="#a5b4fc" />
        </div>
        <div className="kpi-value" style={{ color: '#a5b4fc' }}>
          {mttrDisplay}
        </div>
        <div className="kpi-sub">
          vs ~{Math.round(stats.manualBaselineMttrSeconds / 60)}m manual NOC triage baseline
        </div>
      </div>

      <div className="kpi-card">
        <div className="kpi-label">
          <span>Recurring / Flap Patterns</span>
          <Repeat size={15} color="#fbbf24" />
        </div>
        <div className="kpi-value" style={{ color: '#fbbf24' }}>
          {stats.recurringPatternsDetected}
        </div>
        <div className="kpi-sub">
          Safety guardrails: {stats.recentAutoActionsInWindow}/{stats.maxAutoActionsPerWindow} auto-runs in window
        </div>
      </div>
    </section>
  );
}
