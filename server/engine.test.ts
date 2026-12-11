import assert from 'node:assert/strict';
import test from 'node:test';
import { CoreGuardEngine } from './engine.ts';
import { runSimulationScenario } from './simulator.ts';

test('correlates UPF N4 alarm storm into 1 root incident and auto-heals', async () => {
  const engine = new CoreGuardEngine({ stepDelayMs: 0, cooldownMs: 0 });
  engine.setAutomationMode('AUTO_HEAL');

  const res = await runSimulationScenario(engine, 'upf_n4_storm', 0);
  // Allow async auto-remediation promise microtasks to flush
  await new Promise((r) => setTimeout(r, 25));

  const snapshot = engine.getSnapshot();
  assert.equal(res.alarmsEmitted, 19);
  assert.equal(snapshot.stats.totalAlarmsIngested, 19);
  assert.equal(snapshot.stats.totalIncidents, 1);
  assert.equal(snapshot.stats.suppressedAlarms, 18);
  assert.ok(snapshot.stats.noiseReductionPct >= 90);

  const incident = snapshot.incidents[0];
  assert.equal(incident.rootNodeId, 'upf-01');
  assert.equal(incident.status, 'RESOLVED');
  assert.equal(incident.execution?.status, 'VERIFIED_SUCCESS');

  const upf1 = snapshot.nodes.find((n) => n.id === 'upf-01');
  const upf2 = snapshot.nodes.find((n) => n.id === 'upf-02');
  assert.equal(upf1?.status, 'draining');
  assert.equal(upf2?.status, 'healthy');
  assert.ok((upf2?.metrics.activeSessions ?? 0) > 10000);

  engine.close();
});

test('queues incident for human approval in APPROVAL_REQUIRED mode and resolves after approval', async () => {
  const engine = new CoreGuardEngine({ stepDelayMs: 0, cooldownMs: 0 });
  engine.setAutomationMode('APPROVAL_REQUIRED');

  await runSimulationScenario(engine, 'ip_pool_exhaustion', 0);
  let snapshot = engine.getSnapshot();
  assert.equal(snapshot.incidents.length, 1);
  assert.equal(snapshot.incidents[0].status, 'AWAITING_APPROVAL');
  assert.equal(snapshot.incidents[0].execution?.status, 'PENDING_APPROVAL');

  const pgwBefore = snapshot.nodes.find((n) => n.id === 'pgw-01');
  assert.equal(pgwBefore?.metrics.ipPoolUsedPct, 99);

  await engine.approveAndExecute(snapshot.incidents[0].id, 'anukul');
  snapshot = engine.getSnapshot();

  assert.equal(snapshot.incidents[0].status, 'RESOLVED');
  assert.equal(snapshot.incidents[0].execution?.approvedBy, 'anukul');
  const pgwAfter = snapshot.nodes.find((n) => n.id === 'pgw-01');
  assert.equal(pgwAfter?.metrics.ipPoolUsedPct, 58);

  engine.close();
});

test('detects rapid SCTP flapping as recurring pattern', async () => {
  const engine = new CoreGuardEngine({ stepDelayMs: 0, cooldownMs: 0 });
  engine.setAutomationMode('APPROVAL_REQUIRED');

  await runSimulationScenario(engine, 'sctp_flap', 0);
  const snapshot = engine.getSnapshot();

  assert.equal(snapshot.incidents.length, 1);
  assert.equal(snapshot.incidents[0].flapDetected, true);
  assert.equal(snapshot.incidents[0].isRecurring, true);
  assert.equal(snapshot.stats.recurringPatternsDetected, 1);

  engine.close();
});

test('trips safety circuit breaker when auto-actions exceed threshold in window', async () => {
  const engine = new CoreGuardEngine({
    stepDelayMs: 0,
    cooldownMs: 0,
    maxAutoActionsPerWindow: 2,
    circuitWindowMs: 60_000,
  });
  engine.setAutomationMode('AUTO_HEAL');

  await runSimulationScenario(engine, 'upf_n4_storm', 0);
  await new Promise((r) => setTimeout(r, 20));
  await runSimulationScenario(engine, 'ip_pool_exhaustion', 0);
  await new Promise((r) => setTimeout(r, 20));
  // 3rd incident should trip the breaker and pause for approval
  await runSimulationScenario(engine, 'dra_congestion', 0);
  await new Promise((r) => setTimeout(r, 20));

  const snapshot = engine.getSnapshot();
  assert.equal(snapshot.stats.circuitBreakerTripped, true);
  assert.equal(snapshot.incidents[0].status, 'AWAITING_APPROVAL');

  engine.resetCircuitBreaker();
  assert.equal(engine.getSnapshot().stats.circuitBreakerTripped, false);

  engine.close();
});

test('exports Prometheus metrics and Markdown postmortem report', async () => {
  const engine = new CoreGuardEngine({ stepDelayMs: 0, cooldownMs: 0 });
  await runSimulationScenario(engine, 'dra_congestion', 0);
  await new Promise((r) => setTimeout(r, 20));

  const incId = engine.getSnapshot().incidents[0].id;
  const md = engine.generatePostmortemMarkdown(incId);
  assert.ok(md && md.includes(`# Postmortem Report: ${incId}`));
  assert.ok(md.includes('Alarm Correlation & Noise Reduction'));

  const prom = engine.toPrometheusMetrics();
  assert.ok(prom.includes('coreguard_alarms_ingested_total 11'));
  assert.ok(prom.includes('coreguard_alarms_suppressed_total 10'));

  engine.close();
});
