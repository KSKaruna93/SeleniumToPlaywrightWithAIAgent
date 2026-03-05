import 'dotenv/config.js';
import { createServer, IncomingMessage, ServerResponse } from 'http';
import { readFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

// If your orchestrator is authored in TypeScript, prefer importing without the .js extension.
// If you're importing the compiled JS, keep the .js extension.

import {SeleniumMigrationOrchestrator} from '@agentic-marketplace/selenium-migration-orchestrator';
import { SeleniumRepoScanner } from '@agentic-marketplace/selenium-repo-scanner';
import { SeleniumPlaywrightConverter } from '@agentic-marketplace/selenium-playwright-converter';
import { SeleniumOutputValidator } from '@agentic-marketplace/selenium-output-validator';

// MessageBus from your package (NATS-backed, typically)
import { MessageBus } from '@agentic-marketplace/message-bus';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

type JobResults = Record<string, any>;

interface AgentMessage {
  from: string;
  to: string;
  task: 'migrate' | 'get-status' | 'escalate';
  payload: any;
}

interface MigrateRequestBody {
  repoUrl: string;
  jobId: string;
}

(async () => {
  const jobResults: JobResults = {};

  // Create and connect the MessageBus (e.g., to NATS)
  const bus = new MessageBus();
  await bus.connect();

  // Instantiate all agents using SAME bus

const repoScanner = new SeleniumRepoScanner(
  'selenium-repo-scanner',
  bus,
  '1.0.0'
);

const converter = new SeleniumPlaywrightConverter(
  'selenium-playwright-converter',
  bus,
  '1.0.0'
);

const validator = new SeleniumOutputValidator(
  'selenium-output-validator',
  bus,
  '1.0.0'
);

const orchestrator = new SeleniumMigrationOrchestrator(
  'selenium-migration-orchestrator',
  bus,
  '1.0.0'
);

// Start agents in dependency order
await repoScanner.start();
console.log('✓ selenium-repo-scanner started');

await converter.start();
console.log('✓ selenium-playwright-converter started');

await validator.start();
console.log('✓ selenium-output-validator started');

await orchestrator.start();
console.log('✓ selenium-migration-orchestrator started');

console.log('[UI] Selenium Migration UI started');

  // Simple HTTP server to serve UI and provide API endpoints
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    // TEMP LOGGING: Log inbound request path and method
    console.log(`[SERVER] ${req.method} ${req.url}`);
    // CORS
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(200);
      res.end();
      return;
    }

    try {
      // --- API: /api/migrate (POST) ---
      if (req.url?.startsWith('/api/migrate') && req.method === 'POST') {
        console.log('[API] /api/migrate POST called');
        const body = await readRequestBody(req);
        let parsed: MigrateRequestBody;

        try {
          parsed = JSON.parse(body);
        } catch {
          console.error('[API] Invalid JSON body:', body);
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid JSON body' }));
          return;
        }

        const { repoUrl, jobId } = parsed || {};
        console.log(`[API] Received migrate request: repoUrl=${repoUrl}, jobId=${jobId}`);
        if (!repoUrl || !jobId) {
          console.error('[API] Missing repoUrl or jobId');
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing repoUrl or jobId' }));
          return;
        }

        const message: AgentMessage = {
          from: 'ui',
          to: 'agent',
          task: 'migrate',
          payload: { repoUrl, jobId },
        };

        let result;
        try {
          result = await orchestrator.handle(message);
          console.log('[API] Orchestrator handle result:', result);
          if (result?.success) {
            jobResults[jobId] = result.results;
          }
        } catch (err: any) {
          console.error('[API] Error in orchestrator.handle:', err);
          result = { success: false, error: err && typeof err === 'object' && 'message' in err ? err.message : String(err) || 'Unknown error' };
        }

        res.writeHead(result.success ? 200 : 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));

        return;
      }

      // --- API: /api/status?jobId=... (GET) ---
      if (req.url?.startsWith('/api/status') && req.method === 'GET') {
        const url = new URL(req.url, `http://${req.headers.host}`);
        const jobId = url.searchParams.get('jobId');
        console.log(`[API] /api/status GET called for jobId=${jobId}`);

        if (!jobId) {
          console.error('[API] Missing jobId in status request');
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing jobId' }));
          return;
        }

        try {
          const status = await orchestrator.handle({
            from: 'ui',
            to: 'agent',
            task: 'get-status',
            payload: { jobId },
          });
          console.log('[API] Status result:', status);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(status));
        } catch (err) {
          console.error('[API] Error in orchestrator.handle (status):', err);
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Internal server error' }));
        }
        return;
      }

      // --- API: /api/results?jobId=... (GET) ---
      if (req.url?.startsWith('/api/results') && req.method === 'GET') {
        const url = new URL(req.url, `http://${req.headers.host}`);
        const jobId = url.searchParams.get('jobId');
        console.log(`[API] /api/results GET called for jobId=${jobId}`);

        if (!jobId) {
          console.error('[API] Missing jobId in results request');
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Missing jobId' }));
          return;
        }

        const results = jobResults[jobId] || {};
        console.log('[API] Results returned:', results);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(results));
        return;
      }

      // --- Static files ---
      
const { pathname } = new URL(req.url!, `http://${req.headers.host}`);

if (req.method === 'GET') {

  if (pathname === '/' || pathname === '/index.html') {
    serveFile(res, 'index.html', 'text/html');
    return;
  }

  if (pathname === '/styles.css') {
    serveFile(res, 'styles.css', 'text/css');
    return;
  }

  if (pathname === '/app.js') {
    serveFile(res, 'app.js', 'application/javascript');
    return;
  }

  if (pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'selenium-migration-ui' }));
    return;
  }

  // fallback for ANY non-API route → SPA router support
  if (!pathname.startsWith('/api/')) {
    serveFile(res, 'index.html', 'text/html');
    return;
  }
}

    } catch (err: any) {
      console.error('Request handling error:', err?.message || err);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Internal server error' }));
    }
  });

  server.listen(PORT, () => {
    console.log(`✓ Selenium Migration UI server running on http://localhost:${PORT}`);
    console.log(`  - Job submission: http://localhost:${PORT}/`);
    console.log(`  - Health check: http://localhost:${PORT}/health`);
  });

  // Graceful shutdown
  process.on('SIGINT', () => {
    console.log('\n👋 Shutting down gracefully...');
    server.close(() => {
      console.log('Server closed');
      process.exit(0);
    });
  });
})().catch((err) => {
  console.error('Fatal bootstrap error:', err);
  process.exit(1);
});

/**
 * Helpers
 */


function serveFile(res: ServerResponse, filename: string, contentType: string): void {
  try {
    const candidates = [
      join(__dirname, filename),                 // dist beside server
      join(__dirname, '..', 'src', filename),    // dev src folder
      join(process.cwd(), 'public', filename),   // optional public folder
    ];

    let content: string | null = null;
    for (const p of candidates) {
      try {
        content = readFileSync(p, 'utf-8');
        break;
      } catch { /* try next */ }
    }

    if (!content) {
      console.error(`Static file not found: ${filename} (tried: ${candidates.join(', ')})`);
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `File not found: ${filename}` }));
      return;
    }

    res.writeHead(200, { 'Content-Type': contentType });
    res.end(content);
  } catch (error: any) {
    console.error(`Error serving ${filename}:`, error?.message || error);
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Internal server error' }));
  }
}


function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf-8');
    });
    req.on('end', () => resolve(body));
    req.on('error', (err) => reject(err));
  });
}
