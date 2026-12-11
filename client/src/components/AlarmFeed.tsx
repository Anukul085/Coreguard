import { BellRing, ScrollText } from 'lucide-react';
import type { AuditEntry, RawAlarm } from '../types.ts';

interface AlarmFeedProps {
  alarms: RawAlarm[];
  auditLog: AuditEntry[];
}

export function AlarmFeed({ alarms, auditLog }: AlarmFeedProps) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="card-header">
          <h2 className="section-title">
            <BellRing size={16} color="#f59e0b" />
            Incoming Raw Telecom Alarm Stream
          </h2>
          <span className="mono" style={{ fontSize: 11, color: '#8b9bb4' }}>
            showing latest {alarms.length}
          </span>
        </div>

        {alarms.length === 0 ? (
          <div className="empty-state">No raw alarms ingested yet.</div>
        ) : (
          <div className="feed-list">
            {alarms.map((alarm) => (
              <div
                key={alarm.id}
                className={`alarm-row ${alarm.suppressedByRoot ? 'suppressed' : ''}`}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className={`badge ${alarm.severity === 'CRITICAL' ? 'badge-critical' : 'badge-major'}`}>
                      {alarm.severity}
                    </span>
                    <strong className="mono" style={{ fontSize: 11.5 }}>
                      {alarm.nodeId}
                    </strong>
                    <span className="mono" style={{ fontSize: 11, color: '#7dd3fc' }}>
                      {alarm.alarmCode}
                    </span>
                    <span className="mono" style={{ fontSize: 10.5, color: '#8b9bb4' }}>
                      [{alarm.iface}]
                    </span>
                  </div>
                  <div style={{ color: '#cbd5e1', fontSize: 11.5 }}>{alarm.summary}</div>
                </div>

                <div style={{ flexShrink: 0, textAlign: 'right' }}>
                  {alarm.suppressedByRoot ? (
                    <span className="badge badge-suppressed">
                      SUPPRESSED → {alarm.correlatedIncidentId}
                    </span>
                  ) : (
                    <span className="badge badge-info">
                      ROOT → {alarm.correlatedIncidentId}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="section-title">
            <ScrollText size={16} color="#a5b4fc" />
            Automation Policy &amp; Audit Trail
          </h2>
        </div>
        <div className="feed-list" style={{ maxHeight: 200 }}>
          {auditLog.map((entry) => (
            <div key={entry.id} className="audit-row">
              <span
                className="mono"
                style={{
                  fontSize: 10.5,
                  color:
                    entry.level === 'success'
                      ? '#34d399'
                      : entry.level === 'error'
                        ? '#f87171'
                        : entry.level === 'warn'
                          ? '#fbbf24'
                          : '#7dd3fc',
                  minWidth: 110,
                }}
              >
                [{entry.action}]
              </span>
              <span style={{ color: '#dbeafe', flex: 1 }}>{entry.message}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
