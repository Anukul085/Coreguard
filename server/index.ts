import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { CoreGuardEngine, type AlarmInput } from './engine.ts';
import { RUNBOOKS } from './runbooks.ts';
import { SCENARIOS, runSimulationScenario } from './simulator.ts';
import type { AutomationMode, ScenarioId } from './types.ts';

const PORT = Number(process.env.PORT ?? 3001);
const DB_PATH = process.env.COREGUARD_DB ?? path.resolve(import.meta.dirname, '../data/coreguard.db');
const DIST_DIR = path.resolve(import.meta.dirname, '../dist/client');

const engine = new CoreGuardEngine({ dbPath: DB_PATH });
const sseClients = new Set<http.ServerResponse>();

engine.on('update', (snapshot) => {
  const payload = `data: ${JSON.stringify(snapshot)}\n\n`;
  for (const res of sseClients) {
    res.write(payload);
  }
});

function sendJson(res: http.ServerResponse, statusCode: number, data: unknown): void {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(data));
}

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

function tryServeStatic(reqPath: string, res: http.ServerResponse): boolean {
  if (!fs.existsSync(DIST_DIR)) return false;

  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(DIST_DIR, `.${cleanPath}`);
  if (!resolved.startsWith(DIST_DIR)) return false;

  let filePath = resolved;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }
  if (!fs.existsSync(filePath)) return false;

  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

const server = http.createServer(async (req, res) => {
  const method = req.method ?? 'GET';
  const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const pathname = url.pathname;

  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  try {
    if (method === 'GET' && pathname === '/health') {
      sendJson(res, 200, { ok: true, service: 'coreguard', uptimeSec: Math.round(process.uptime()) });
      return;
    }

    if (method === 'GET' && pathname === '/metrics') {
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
      res.end(engine.toPrometheusMetrics());
      return;
    }

    if (method === 'GET' && pathname === '/api/snapshot') {
      sendJson(res, 200, engine.getSnapshot());
      return;
    }

    if (method === 'GET' && pathname === '/api/scenarios') {
      sendJson(res, 200, SCENARIOS);
      return;
    }

    if (method === 'GET' && pathname === '/api/runbooks') {
      sendJson(
        res,
        200,
        RUNBOOKS.map((rb) => ({
          id: rb.id,
          name: rb.name,
          description: rb.description,
          risk: rb.risk,
          triggerAlarmCodes: rb.triggerAlarmCodes,
          stepCount: rb.steps.length,
        })),
      );
      return;
    }

    if (method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      });
      res.write(`data: ${JSON.stringify(engine.getSnapshot())}\n\n`);
      sseClients.add(res);
      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/alarms') {
      const body = await readJsonBody<AlarmInput>(req);
      if (!body.nodeId || !body.alarmCode || !body.severity || !body.iface || !body.summary) {
        sendJson(res, 400, { error: 'Missing required alarm fields (nodeId, alarmCode, severity, iface, summary)' });
        return;
      }
      const result = engine.ingestAlarm(body);
      sendJson(res, 201, result);
      return;
    }

    const simMatch = pathname.match(/^\/api\/simulate\/([^/]+)$/);
    if (method === 'POST' && simMatch) {
      const scenarioId = simMatch[1] as ScenarioId;
      if (!SCENARIOS.some((s) => s.id === scenarioId)) {
        sendJson(res, 404, { error: `Unknown scenario: ${scenarioId}` });
        return;
      }
      const result = await runSimulationScenario(engine, scenarioId, 55);
      sendJson(res, 200, result);
      return;
    }

    const approveMatch = pathname.match(/^\/api\/incidents\/([^/]+)\/approve$/);
    if (method === 'POST' && approveMatch) {
      const incident = await engine.approveAndExecute(approveMatch[1], 'noc-engineer');
      if (!incident) {
        sendJson(res, 404, { error: 'Incident not found' });
        return;
      }
      sendJson(res, 200, incident);
      return;
    }

    const dryRunMatch = pathname.match(/^\/api\/incidents\/([^/]+)\/dry-run$/);
    if (method === 'POST' && dryRunMatch) {
      const incident = await engine.executeRunbook(dryRunMatch[1], 'DRY_RUN', 'noc-engineer');
      if (!incident) {
        sendJson(res, 404, { error: 'Incident not found' });
        return;
      }
      sendJson(res, 200, incident);
      return;
    }

    const pmMatch = pathname.match(/^\/api\/incidents\/([^/]+)\/postmortem$/);
    if (method === 'GET' && pmMatch) {
      const markdown = engine.generatePostmortemMarkdown(pmMatch[1]);
      if (!markdown) {
        sendJson(res, 404, { error: 'Incident not found' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(markdown);
      return;
    }

    if (method === 'POST' && pathname === '/api/settings/mode') {
      const body = await readJsonBody<{ mode?: AutomationMode }>(req);
      if (!body.mode || !['AUTO_HEAL', 'APPROVAL_REQUIRED', 'DRY_RUN'].includes(body.mode)) {
        sendJson(res, 400, { error: 'Invalid mode. Use AUTO_HEAL, APPROVAL_REQUIRED, or DRY_RUN.' });
        return;
      }
      engine.setAutomationMode(body.mode);
      sendJson(res, 200, { mode: body.mode });
      return;
    }

    if (method === 'POST' && pathname === '/api/settings/circuit-breaker/reset') {
      engine.resetCircuitBreaker();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'POST' && pathname === '/api/reset') {
      engine.resetTopologyAndState();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (method === 'GET' && tryServeStatic(pathname, res)) {
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    sendJson(res, 500, { error: message });
  }
});

server.listen(PORT, () => {
  console.log(`CoreGuard NOC Automation Server listening on http://localhost:${PORT}`);
});
