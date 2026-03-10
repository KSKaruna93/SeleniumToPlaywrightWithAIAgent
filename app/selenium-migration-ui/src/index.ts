import 'dotenv/config.js';
import { createServer, IncomingMessage, ServerResponse } from 'http';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createGzip } from 'zlib';
import { Readable } from 'stream';

import { SeleniumMigrationOrchestrator } from '@agentic-marketplace/selenium-migration-orchestrator';
import { SeleniumRepoScanner } from '@agentic-marketplace/selenium-repo-scanner';
import { SeleniumPlaywrightConverter } from '@agentic-marketplace/selenium-playwright-converter';
import { SeleniumOutputValidator } from '@agentic-marketplace/selenium-output-validator';
import { MessageBus } from '@agentic-marketplace/message-bus';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

// ─── Types ────────────────────────────────────────────────────────────────────

type JobState = 'pending' | 'scanning' | 'converting' | 'validating' | 'complete' | 'escalated' | 'error';

interface JobRecord {
  jobId:            string;
  repoUrl:          string;
  state:            JobState;
  startTime:        string;
  endTime?:         string;
  convertedFiles:   ConvertedFile[];
  confidenceReport?: ConfidenceReport;
  summary?:         string;
  error?:           string;
  // In-flight tracking (written by migration.state subscription)
  currentAgent?:    string;
  progress?:        { scanned: boolean; converted: boolean; validated: boolean };
}

interface ConvertedFile {
  path:            string;
  newPath?:        string;
  content:         string;
  conversionNotes: string[];
  isScaffold:      boolean;
}

interface LowConfidenceItem {
  file:           string;
  confidence:     number;
  issue:          string;
  lineDetails:    Array<{ line: number; pattern: string }>;
  recommendation: string;
}

interface ConfidenceReport {
  totalFiles:          number;
  highConfidenceFiles: number;
  lowConfidenceFiles:  number;
  lowConfidenceItems:  LowConfidenceItem[];
  overallConfidence:   number;
  validationDate:      string;
  summary:             string;
  perFileDetails:      any[];
}

interface MigrateRequestBody {
  repoUrl: string;
  jobId:   string;
}

const ORCHESTRATOR_AGENT = 'selenium-migration-orchestrator';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function stripMarkdownFences(content: string): string {
  return content
    .replace(/^```[a-z]*\n?/i, '')
    .replace(/\n?```\s*$/i, '')
    .trim();
}

function normaliseFile(f: any): ConvertedFile {
  return {
    path:            f.newPath || f.path || 'unknown',
    content:         stripMarkdownFences(f.content || ''),
    conversionNotes: f.conversionNotes || [],
    isScaffold:      f.isScaffold || false,
  };
}

function buildJsonBundle(record: JobRecord): string {
  const files = record.convertedFiles.map((f) => ({
    path:            f.path,
    content:         f.content,
    conversionNotes: f.conversionNotes,
    isScaffold:      f.isScaffold,
  }));
  return JSON.stringify(
    {
      jobId:            record.jobId,
      repoUrl:          record.repoUrl,
      generatedAt:      new Date().toISOString(),
      summary:          record.summary,
      confidenceReport: record.confidenceReport,
      files,
    },
    null,
    2
  );
}

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk: Buffer) => { body += chunk.toString('utf-8'); });
    req.on('end',  ()             => resolve(body));
    req.on('error', (err)         => reject(err));
  });
}

function serveFile(res: ServerResponse, filename: string, contentType: string): void {
  const candidates = [
    join(__dirname, filename),
    join(__dirname, '..', 'src', filename),
    join(process.cwd(), 'public', filename),
  ];
  for (const p of candidates) {
    try {
      const content = readFileSync(p, 'utf-8');
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content);
      return;
    } catch { /* try next */ }
  }
  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: `File not found: ${filename}` }));
}

// ─── Bootstrap ────────────────────────────────────────────────────────────────

(async () => {
  const jobStore = new Map<string, JobRecord>();

  const bus = new MessageBus();
  await bus.connect();

  // ── migration.state — real-time in-flight stage updates ───────────────────
  // Orchestrator publishes here at each transition (scanning/converting/validating).
  // Keeps jobStore current so /api/status never needs a NATS round-trip.
  bus.subscribe(
    'migration.state',
    (data: { jobId: string; state: JobState; currentAgent?: string; progress?: any }) => {
      if (!data.jobId) return;
      const record = jobStore.get(data.jobId);
      if (record) {
        record.state = data.state;
        if (data.progress)     record.progress     = data.progress;
        if (data.currentAgent) record.currentAgent = data.currentAgent;
        console.log(`[UI] Job ${data.jobId} → state update: ${data.state}`);
      }
    }
  );
  console.log('✓ Subscribed to migration.state');

  // ── migration.results — terminal result written by orchestrator ───────────
  bus.subscribe(
    'migration.results',
    (data: {
      jobId:    string;
      success:  boolean;
      state?:   string;
      results?: {
        convertedFiles?:   any[];
        confidenceReport?: ConfidenceReport;
        summary?:          string;
      };
      error?: string;
    }) => {
      if (!data.jobId) return;

      const existing = jobStore.get(data.jobId);
      const endTime  = new Date().toISOString();

      if (data.success && data.results) {
        const convertedFiles = (data.results.convertedFiles ?? []).map(normaliseFile);

        const finalState: JobState =
          data.state === 'escalated' ? 'escalated' :
          data.state === 'complete'  ? 'complete'  :
          'complete';

        const record: JobRecord = {
          ...(existing ?? {}),
          jobId:            data.jobId,
          repoUrl:          existing?.repoUrl ?? '',
          state:            finalState,
          startTime:        existing?.startTime ?? new Date().toISOString(),
          endTime,
          convertedFiles,
          confidenceReport: data.results.confidenceReport,
          summary:          data.results.summary,
        };
        jobStore.set(data.jobId, record);

        console.log(
          `[UI] Job ${data.jobId} → state: ${finalState} | ` +
          `files: ${convertedFiles.length} | ` +
          `confidence: ${((data.results.confidenceReport?.overallConfidence ?? 0) * 100).toFixed(1)}%`
        );
      } else {
        const record: JobRecord = {
          ...(existing ?? {}),
          jobId:          data.jobId,
          repoUrl:        existing?.repoUrl ?? '',
          state:          'error',
          startTime:      existing?.startTime ?? new Date().toISOString(),
          endTime,
          convertedFiles: existing?.convertedFiles ?? [],
          error:          data.error ?? 'Migration failed',
        };
        jobStore.set(data.jobId, record);
        console.error(`[UI] Job ${data.jobId} → error: ${record.error}`);
      }
    }
  );
  console.log('✓ Subscribed to migration.results');

  // Start agents
  const repoScanner  = new SeleniumRepoScanner('selenium-repo-scanner', bus, '1.0.0');
  const converter    = new SeleniumPlaywrightConverter('selenium-playwright-converter', bus, '1.0.0');
  const validator    = new SeleniumOutputValidator('selenium-output-validator', bus, '1.0.0');
  const orchestrator = new SeleniumMigrationOrchestrator(ORCHESTRATOR_AGENT, bus, '1.0.0');

  await repoScanner.start();  console.log('✓ selenium-repo-scanner started');
  await converter.start();    console.log('✓ selenium-playwright-converter started');
  await validator.start();    console.log('✓ selenium-output-validator started');
  await orchestrator.start(); console.log('✓ selenium-migration-orchestrator started');

  console.log('[UI] Selenium Migration UI server bootstrapped');

  // ─── HTTP Server ─────────────────────────────────────────────────────────────

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
   // console.log(`[SERVER] ${req.method} ${req.url}`);

    res.setHeader('Access-Control-Allow-Origin',  '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') { res.writeHead(200); res.end(); return; }

    try {
      const rawUrl = req.url ?? '/';
      const url    = new URL(rawUrl, `http://${req.headers.host}`);

      // ── POST /api/migrate ──────────────────────────────────────────────────
      if (url.pathname === '/api/migrate' && req.method === 'POST') {
        const body = await readRequestBody(req);
        let parsed: MigrateRequestBody;
        try { parsed = JSON.parse(body); }
        catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid JSON body' }));
          return;
        }

        const { repoUrl, jobId } = parsed ?? {};
        if (!repoUrl || !jobId) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing repoUrl or jobId' }));
          return;
        }

        jobStore.set(jobId, {
          jobId,
          repoUrl,
          state:          'pending',
          startTime:      new Date().toISOString(),
          convertedFiles: [],
        });

        try {
          await bus.publish(`agent.${ORCHESTRATOR_AGENT}`, {
            from: 'ui', to: ORCHESTRATOR_AGENT,
            task: 'migrate',
            payload: { repoUrl, jobId },
          });
          console.log(`[API] Published migrate request — jobId=${jobId}`);
          res.writeHead(202, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: true, jobId, message: 'Migration job accepted' }));
        } catch (err: any) {
          jobStore.delete(jobId);
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: err?.message ?? String(err) }));
        }
        return;
      }

      // ── GET /api/status?jobId= ─────────────────────────────────────────────
      if (url.pathname === '/api/status' && req.method === 'GET') {
        const jobId = url.searchParams.get('jobId');
        if (!jobId) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing jobId' }));
          return;
        }

        const local = jobStore.get(jobId);
        if (!local) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ success: false, error: `Job not found: ${jobId}` }));
          return;
        }

        // jobStore is kept live by migration.state subscription — no NATS round-trip needed
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          success:      true,
          jobId,
          state:        local.state,
          currentAgent: local.currentAgent,
          progress:     local.progress ?? {
            scanned:   ['converting', 'validating', 'complete', 'escalated'].includes(local.state),
            converted: ['validating', 'complete', 'escalated'].includes(local.state),
            validated: ['complete', 'escalated'].includes(local.state),
          },
          endTime:    local.endTime,
          fileCount:  local.convertedFiles.length,
          confidence: local.confidenceReport?.overallConfidence,
          error:      local.error,
        }));
        return;
      }

      // ── GET /api/results?jobId= ────────────────────────────────────────────
      if (url.pathname === '/api/results' && req.method === 'GET') {
        const jobId = url.searchParams.get('jobId');
        if (!jobId) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing jobId' }));
          return;
        }

        const record = jobStore.get(jobId);
        if (!record || !['complete', 'escalated'].includes(record.state)) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Results not yet available', state: record?.state ?? 'unknown' }));
          return;
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          jobId,
          state:            record.state,
          fileCount:        record.convertedFiles.length,
          summary:          record.summary,
          confidenceReport: record.confidenceReport,
          files: record.convertedFiles.map((f) => ({
            path:            f.path,
            isScaffold:      f.isScaffold,
            conversionNotes: f.conversionNotes,
          })),
        }));
        return;
      }

      // ── GET /api/download/:jobId ───────────────────────────────────────────
      // ?format=json (default) → plain JSON for UI internal fetch (res.json() safe)
      // ?format=zip            → gzip stream for browser "Save file" download
      if (url.pathname.startsWith('/api/download/') && req.method === 'GET') {
        const jobId  = decodeURIComponent(url.pathname.replace('/api/download/', ''));
        const record = jobStore.get(jobId);

        if (!record || record.convertedFiles.length === 0) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'No results found for this job' }));
          return;
        }

        console.log(`[API] /api/download — ${record.convertedFiles.length} file(s) for job ${jobId}`);
        record.convertedFiles.forEach((f) =>
          console.log(`  ${f.isScaffold ? '[scaffold]' : '[test]    '} ${f.path}`)
        );

        // ── CRITICAL: only gzip when explicitly requested ──────────────────
        // Defaulting to gzip caused "Unexpected token ''" JSON parse errors in
        // the UI because res.json() cannot decode a gzip stream.
        const format = url.searchParams.get('format') ?? 'json';
        console.log(`[API] /api/download format=${format}`);

        if (format === 'zip') {
          const bundle   = buildJsonBundle(record);
          const gzip     = createGzip();
          const readable = Readable.from([bundle]);
          res.writeHead(200, {
            'Content-Type':        'application/gzip',
            'Content-Disposition': `attachment; filename="migration-${jobId}.json.gz"`,
          });
          readable.pipe(gzip).pipe(res);
        } else {
          // Plain JSON — safe for fetch().json() in the browser
          const payload = buildJsonBundle(record);
          res.writeHead(200, {
            'Content-Type':   'application/json',
            'Content-Length': Buffer.byteLength(payload).toString(),
          });
          res.end(payload);
        }
        return;
      }

      // ── GET /api/report/:jobId ─────────────────────────────────────────────
      if (url.pathname.startsWith('/api/report/') && req.method === 'GET') {
        const jobId  = decodeURIComponent(url.pathname.replace('/api/report/', ''));
        const record = jobStore.get(jobId);

        if (!record?.confidenceReport) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Confidence report not available for this job' }));
          return;
        }

        const report = JSON.stringify(
          {
            jobId,
            repoUrl:          record.repoUrl,
            generatedAt:      new Date().toISOString(),
            state:            record.state,
            confidenceReport: record.confidenceReport,
          },
          null,
          2
        );

        res.writeHead(200, {
          'Content-Type':        'application/json',
          'Content-Disposition': `attachment; filename="confidence-report-${jobId}.json"`,
        });
        res.end(report);
        return;
      }

      // ── Health ─────────────────────────────────────────────────────────────
      if (url.pathname === '/health' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', service: 'selenium-migration-ui', jobs: jobStore.size }));
        return;
      }

      // ── Static files ───────────────────────────────────────────────────────
      if (req.method === 'GET') {
        if (url.pathname === '/' || url.pathname === '/index.html') { serveFile(res, 'index.html', 'text/html');              return; }
        if (url.pathname === '/styles.css')                         { serveFile(res, 'styles.css', 'text/css');               return; }
        if (url.pathname === '/app.js')                             { serveFile(res, 'app.js',     'application/javascript'); return; }
        if (!url.pathname.startsWith('/api/'))                      { serveFile(res, 'index.html', 'text/html');              return; }
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));

    } catch (err: any) {
      console.error('Request handling error:', err?.message ?? err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Internal server error' }));
    }
  });

  server.listen(PORT, () => {
    console.log(`✓ Selenium Migration UI server running on http://localhost:${PORT}`);
    console.log(`  - Dashboard  : http://localhost:${PORT}/`);
    console.log(`  - Health     : http://localhost:${PORT}/health`);
  });

  process.on('SIGINT', () => {
    console.log('\n👋 Shutting down gracefully...');
    server.close(() => process.exit(0));
  });
})().catch((err) => {
  console.error('Fatal bootstrap error:', err);
  process.exit(1);
});