import { CheckCircle2, FileText, Loader2, Play, ShieldAlert, Terminal, Wrench } from 'lucide-react';
import type { Incident } from '../types.ts';

interface IncidentPanelProps {
  incidents: Incident[];
  onApprove: (incidentId: string) => void;
  onDryRun: (incidentId: string) => void;
  onOpenPostmortem: (incidentId: string) => void;
}

function statusBadgeClass(status: Incident['status']): string {
  switch (status) {
    case 'RESOLVED':
      return 'badge badge-resolved';
    case 'AWAITING_APPROVAL':
    case 'ESCALATED':
      return 'badge badge-warn';
    case 'REMEDIATING':
    case 'VERIFYING':
      return 'badge badge-info';
    default:
      return 'badge badge-critical';
  }
}

export function IncidentPanel({
  incidents,
  onApprove,
  onDryRun,
  onOpenPostmortem,
}: IncidentPanelProps) {
  return (
    <div className="card">
      <div className="card-header">
        <h2 className="section-title">
          <Wrench size={16} color="#10b981" />
          Correlated Root-Cause Incidents &amp; Runbooks
        </h2>
        <span className="badge badge-info">{incidents.length} total</span>
      </div>

      {incidents.length === 0 ? (
        <div className="empty-state">
          All packet core nodes are healthy. Click any <strong>Simulate Outage</strong> scenario above
          to watch CoreGuard correlate alarms and run automated remediation.
        </div>
      ) : (
        <div className="incident-list">
          {incidents.map((inc) => (
            <article
              key={inc.id}
              className={`incident-card ${
                inc.status === 'RESOLVED'
                  ? 'is-resolved'
                  : inc.severity === 'CRITICAL'
                    ? 'is-critical'
                    : ''
              }`}
            >
              <div className="incident-top">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className="mono" style={{ fontWeight: 700, fontSize: 12, color: '#38bdf8' }}>
                      {inc.id}
                    </span>
                    <span className={`badge ${inc.severity === 'CRITICAL' ? 'badge-critical' : 'badge-major'}`}>
                      {inc.severity}
                    </span>
                    <span className={statusBadgeClass(inc.status)}>
                      {inc.status.replace('_', ' ')}
                    </span>
                    {inc.isRecurring && (
                      <span className="badge badge-warn">
                        RECURRING #{inc.recurrenceCount}
                      </span>
                    )}
                    {inc.flapDetected && (
                      <span className="badge badge-critical">FLAPPING</span>
                    )}
                  </div>
                  <h3 className="incident-title">{inc.title}</h3>
                </div>
              </div>

              <div className="incident-meta">
                <span>
                  Root: <strong className="mono">{inc.rootNodeId}</strong> ({inc.rootAlarmCode})
                </span>
                <span>•</span>
                <span>
                  <strong>{inc.totalAlarmCount}</strong> alarms →{' '}
                  <strong style={{ color: '#38bdf8' }}>{inc.suppressedAlarmIds.length} suppressed</strong>
                </span>
                {inc.mttrSeconds !== undefined && (
                  <>
                    <span>•</span>
                    <span style={{ color: '#34d399', fontWeight: 600 }}>
                      Resolved in {inc.mttrSeconds}s
                    </span>
                  </>
                )}
              </div>

              {inc.execution && (
                <div className="runbook-box">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Terminal size={13} color="#38bdf8" />
                      {inc.execution.runbookName}
                    </span>
                    <span className="mono" style={{ fontSize: 10.5, color: '#8b9bb4' }}>
                      {inc.execution.status}
                    </span>
                  </div>

                  {inc.execution.steps.map((step) => (
                    <div key={step.stepIndex} className={`step-row ${step.status}`}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontWeight: 600 }}>
                          {step.stepIndex + 1}. {step.title}
                        </span>
                        <span className="mono" style={{ fontSize: 10.5, color: '#94a3b8' }}>
                          {step.status === 'running' ? (
                            <Loader2 size={12} />
                          ) : step.status === 'success' ? (
                            <CheckCircle2 size={12} color="#10b981" />
                          ) : (
                            step.status
                          )}
                        </span>
                      </div>
                      <div className="step-cmd">$ {step.command}</div>
                      {step.output && <div className="step-out">↳ {step.output}</div>}
                    </div>
                  ))}

                  {inc.execution.postCheckSummary && (
                    <div
                      style={{
                        fontSize: 11.5,
                        color: '#34d399',
                        background: 'rgba(16, 185, 129, 0.08)',
                        padding: '6px 8px',
                        borderRadius: 6,
                      }}
                    >
                      ✓ {inc.execution.postCheckSummary}
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {(inc.status === 'AWAITING_APPROVAL' || inc.status === 'OPEN') && inc.matchedRunbookId && (
                  <>
                    <button
                      className="btn btn-primary"
                      onClick={() => onApprove(inc.id)}
                    >
                      <Play size={13} />
                      Approve &amp; Execute Fix
                    </button>
                    <button
                      className="btn"
                      onClick={() => onDryRun(inc.id)}
                    >
                      <ShieldAlert size={13} />
                      Run Dry-Run
                    </button>
                  </>
                )}
                <button
                  className="btn"
                  onClick={() => onOpenPostmortem(inc.id)}
                >
                  <FileText size={13} />
                  Postmortem (.md)
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
