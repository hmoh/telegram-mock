import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { mockEngine } from './server/mockEngine.ts';
import type {
  AgencyEndpoint,
  MockRule,
  ProbeRequest,
} from './src/types/mockStudio.ts';

const PORT = 3000;
const app = express();

app.use(express.json({ limit: '2mb' }));
app.use(
  express.raw({
    type: [
      'text/plain',
      'application/octet-stream',
      'application/xml',
      'text/*',
    ],
    limit: '2mb',
  })
);

function extractRawBodyBuffer(req: express.Request): Buffer {
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8');
  if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
    return Buffer.from(JSON.stringify(req.body), 'utf8');
  }
  return Buffer.alloc(0);
}

// SSE Live Stream for Simulator State, Agencies, Rules, Traffic Logs, and Stateful Memory
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  sendEvent('sim:snapshot', mockEngine.getSnapshot());

  const onAgencies = (agencies: unknown) =>
    sendEvent('agencies:updated', agencies);
  const onRules = (rules: unknown) => sendEvent('rules:updated', rules);
  const onStates = (states: unknown) => sendEvent('state:updated', states);
  const onTraffic = (entry: unknown) => sendEvent('traffic:logged', entry);
  const onTrafficCleared = () => sendEvent('traffic:cleared', {});

  mockEngine.on('agencies:updated', onAgencies);
  mockEngine.on('rules:updated', onRules);
  mockEngine.on('state:updated', onStates);
  mockEngine.on('traffic:logged', onTraffic);
  mockEngine.on('traffic:cleared', onTrafficCleared);

  const heartbeat = setInterval(() => {
    res.write(': ping\n\n');
  }, 15000);

  req.on('close', () => {
    clearInterval(heartbeat);
    mockEngine.off('agencies:updated', onAgencies);
    mockEngine.off('rules:updated', onRules);
    mockEngine.off('state:updated', onStates);
    mockEngine.off('traffic:logged', onTraffic);
    mockEngine.off('traffic:cleared', onTrafficCleared);
  });
});

// Simulator Snapshot & Sync
app.get('/api/snapshot', (_req, res) => {
  res.json(mockEngine.getSnapshot());
});

app.post('/api/sync', (req, res) => {
  const { agencies, rules } = (req.body || {}) as {
    agencies?: AgencyEndpoint[];
    rules?: MockRule[];
  };
  res.json(mockEngine.syncWorkspaceFromClient({ agencies, rules }));
});

// Agency Endpoint CRUD & Start/Stop
app.post('/api/agencies', async (req, res) => {
  try {
    const body = req.body as Partial<AgencyEndpoint> & { id?: string };
    if (!body?.id) {
      res.status(400).json({ error: '유효한 기관 ID가 필요합니다.' });
      return;
    }
    const saved = await mockEngine.upsertAgency({ ...body, id: body.id });
    res.json(saved);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : '기관 설정 저장 실패',
    });
  }
});

app.delete('/api/agencies/:id', async (req, res) => {
  await mockEngine.deleteAgency(req.params.id);
  res.json({ ok: true });
});

app.post('/api/agencies/:id/start', async (req, res) => {
  try {
    const ag = await mockEngine.startAgency(req.params.id);
    res.json(ag);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : '리스너 시작 실패',
    });
  }
});

app.post('/api/agencies/:id/stop', async (req, res) => {
  const ag = await mockEngine.stopAgency(req.params.id);
  res.json(ag || { ok: true });
});

// Rule CRUD
app.post('/api/rules', (req, res) => {
  const rule = req.body as MockRule | undefined;
  if (!rule || !rule.id || !rule.agencyId) {
    res.status(400).json({ error: '유효한 규칙 데이터가 필요합니다.' });
    return;
  }
  res.json(mockEngine.upsertRule(rule));
});

app.delete('/api/rules/:id', (req, res) => {
  mockEngine.deleteRule(req.params.id);
  res.json({ ok: true });
});

// Traffic & Stateful Memory Store Controls
app.post('/api/traffic/clear', (_req, res) => {
  res.json(mockEngine.clearTrafficLogs());
});

app.post('/api/counters/reset', (_req, res) => {
  mockEngine.resetCallCounters();
  res.json({ ok: true });
});

app.post('/api/states/clear', (_req, res) => {
  res.json(mockEngine.clearStates());
});

app.post('/api/states/upsert', (req, res) => {
  const { agencyId, correlationKey, status } = (req.body || {}) as {
    agencyId?: string;
    correlationKey?: string;
    status?: 'ACTIVE' | 'CANCELLED';
  };
  if (!agencyId || !correlationKey) {
    res.status(400).json({ error: '기관과 거래 키를 입력하세요.' });
    return;
  }
  res.json(
    mockEngine.upsertManualState({
      agencyId,
      correlationKey,
      status: status === 'CANCELLED' ? 'CANCELLED' : 'ACTIVE',
    })
  );
});

app.delete('/api/states/:id', (req, res) => {
  res.json(mockEngine.deleteState(req.params.id));
});

// Built-in Client Probe (fires real TCP/HTTP frames to test agencies live)
app.post('/api/probe', async (req, res) => {
  try {
    const probeReq = req.body as ProbeRequest | undefined;
    if (!probeReq || typeof probeReq.payload !== 'string') {
      res.status(400).json({ error: '테스트 송신 전문 데이터가 필요합니다.' });
      return;
    }
    const result = await mockEngine.executeProbe(probeReq);
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : '테스트 발송 처리 중 오류 발생',
    });
  }
});

// Live HTTP Virtual Agency Endpoints
async function handleHttpMock(req: express.Request, res: express.Response) {
  const rawBuf = extractRawBodyBuffer(req);
  const remoteAddr = req.ip || req.socket.remoteAddress || '127.0.0.1';
  const result = await mockEngine.handleHttpAgencyRequest(
    req.params.slug,
    rawBuf,
    remoteAddr
  );

  if (result.dropped) {
    // Keep connection hanging briefly then close without response
    setTimeout(() => {
      if (!res.headersSent) {
        req.socket.destroy();
      }
    }, 5000);
    return;
  }

  if (result.reset) {
    req.socket.destroy();
    return;
  }

  res.status(result.httpStatus);
  res.setHeader('Content-Type', result.contentType);
  res.send(result.body);
}

app.all('/mock/agency/:slug', handleHttpMock);
app.all('/api/mock-agency/:slug', handleHttpMock);

async function bootstrap() {
  await mockEngine.initDefaultListeners();

  const distDir = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TelegramMock agency simulator listening on port ${PORT}`);
  });
}

void bootstrap();
