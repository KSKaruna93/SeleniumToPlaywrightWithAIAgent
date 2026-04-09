import dotenv from 'dotenv';
import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envPath = resolve(__dirname, '../../../../../.env');
const dotenvResult = dotenv.config({ path: envPath });
if (dotenvResult.error) {
  console.warn(`[dotenv] Could not load .env from ${envPath}:`, dotenvResult.error.message);
} else {
  console.log(`[dotenv] Loaded .env from ${envPath}`);
}

import { Agent, AgentMessage } from '@agentic-marketplace/sdk';
import type { AgentCapability } from '@agentic-marketplace/registry';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// ── Local confidence-report types (mirrors exports from selenium-output-validator)
// Defined here to avoid a cross-package type dependency in the orchestrator.
interface ConfidenceReportItem {
  file:           string;
  confidence:     number;
  issue:          string;
  lineDetails?:   Array<{ line: number; pattern: string }>;
  recommendation: string;
}

interface ConfidenceReport {
  totalFiles:          number;
  highConfidenceFiles: number;
  lowConfidenceFiles:  number;
  lowConfidenceItems:  ConfidenceReportItem[];
  overallConfidence:   number;
  validationDate:      string;
  summary?:            string;
  perFileDetails?:     any[];
}

// ─── State Machine ────────────────────────────────────────────────────────────
type MigrationState = 'idle' | 'scanning' | 'converting' | 'validating' | 'complete' | 'escalated' | 'error';

interface MigrationJob {
  jobId: string;
  repoUrl: string;
  state: MigrationState;
  startTime: Date;
  currentAgent?: string;
  progress: {
    scanned: boolean;
    converted: boolean;
    validated: boolean;
  };
  results?: any;
  error?: string;
}

export class SeleniumMigrationOrchestrator extends Agent {
  /** Adjustable parallel processing limit passed to converter (default: 8) */
  private conversionParallelLimit: number = parseInt(process.env.CONVERSION_PARALLEL_LIMIT || '8', 10);

  private llmGatewayClient: Client | null = null;
  private observabilityClient: Client | null = null;
  private rateLimiterClient: Client | null = null;
  private jobs: Map<string, MigrationJob> = new Map();

  constructor(name: string, bus: any, version: string = '1.0.0') {
    super(name, bus, version);
    console.log('[Orchestrator:constructor] bus argument:', bus);
    console.log('[Orchestrator:constructor] this.bus:', this.bus);
  }

  // ─── Capabilities ──────────────────────────────────────────────────────────

  getCapabilities(): AgentCapability[] {
    return [
      {
        name: 'migration-orchestration',
        description: 'Coordinate Selenium to Playwright migration workflows',
        inputSchema: {
          type: 'object',
          properties: {
            repoUrl: { type: 'string', description: 'GitHub repository URL' },
            jobId:  { type: 'string', description: 'Unique job identifier' },
          },
          required: ['repoUrl', 'jobId'],
        },
      },
      {
        name: 'state-management',
        description: 'Manage migration pipeline state machine',
        inputSchema: {
          type: 'object',
          properties: { jobId: { type: 'string', description: 'Job identifier' } },
          required: ['jobId'],
        },
      },
      {
        name: 'human-escalation',
        description: 'Handle escalation for manual review of low-confidence items',
        inputSchema: {
          type: 'object',
          properties: {
            jobId:  { type: 'string', description: 'Job identifier' },
            reason: { type: 'string', description: 'Reason for escalation' },
          },
          required: ['jobId', 'reason'],
        },
      },
    ];
  }

  getMCPServers(): string[] {
    return ['llm-gateway', 'observability-logger', 'rate-limiter'];
  }

  getDescription(): string {
    return 'Orchestrator agent that coordinates Selenium to Playwright migration workflows with state management and human escalation';
  }

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  async start(): Promise<void> {
    await super.start();
    await this.connectMCP();
    this.logMCPConnections();
  }

  private logMCPConnections(): void {
    console.log('[Orchestrator MCP Connections]');
    console.log('llmGatewayClient    :', this.llmGatewayClient    ? 'connected' : 'NOT connected');
    console.log('observabilityClient :', this.observabilityClient ? 'connected' : 'NOT connected');
    console.log('rateLimiterClient   :', this.rateLimiterClient   ? 'connected' : 'NOT connected');
  }

  private async connectMCP(): Promise<void> {
    // llm-gateway
    const llmGatewayPath = join(__dirname, '../../../mcp-servers/llm-gateway/dist/index.js');
    const llmGatewayTransport = new StdioClientTransport({ command: 'node', args: [llmGatewayPath] });
    this.llmGatewayClient = new Client({ name: 'orchestrator-llm-client', version: '1.0.0' }, { capabilities: {} });
    try {
      await this.llmGatewayClient.connect(llmGatewayTransport);
      console.log('✓ orchestrator connected to llm-gateway MCP');
    } catch (error) {
      console.warn('⚠ Could not connect to llm-gateway MCP:', error);
    }

    // observability-logger
    try {
      const observabilityPath = join(__dirname, '../../../mcp-servers/observability-logger/dist/index.js');
      const observabilityTransport = new StdioClientTransport({ command: 'node', args: [observabilityPath] });
      this.observabilityClient = new Client({ name: 'orchestrator-observability-client', version: '1.0.0' }, { capabilities: {} });
      await this.observabilityClient.connect(observabilityTransport);
      console.log('✓ orchestrator connected to observability-logger MCP');
    } catch (error) {
      console.warn('⚠ observability-logger MCP not available:', error);
    }

    // rate-limiter
    try {
      const rateLimiterPath = join(__dirname, '../../../mcp-servers/rate-limiter/dist/index.js');
      const rateLimiterTransport = new StdioClientTransport({ command: 'node', args: [rateLimiterPath] });
      this.rateLimiterClient = new Client({ name: 'orchestrator-rate-limiter-client', version: '1.0.0' }, { capabilities: {} });
      await this.rateLimiterClient.connect(rateLimiterTransport);
      console.log('✓ orchestrator connected to rate-limiter MCP');
    } catch (error) {
      console.warn('⚠ rate-limiter MCP not available:', error);
    }
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  private async checkRateLimit(jobId: string, operation: string): Promise<void> {
    if (!this.rateLimiterClient) return;
    try {
      await this.rateLimiterClient.callTool({
        name: 'check_limit',
        arguments: { agent: 'selenium-migration-orchestrator', operation, jobId },
      });
    } catch (err) {
      console.warn('[rate-limit] check failed:', err);
    }
  }

  private withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
    return Promise.race([
      p,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Timeout after ${ms}ms: ${label}`)), ms)
      ),
    ]);
  }

  /**
   * Publish a task to an agent and wait for it to publish its result back on
   * a dedicated response subject — bypassing the SDK sendMessage request/reply
   * which has a short hardcoded timeout unsuitable for long-running pipeline steps.
   *
   * Convention (must match agent implementations):
   *   publish to : agent.<agentName>
   *   listen on  : result.<agentName>.<jobId>
   */
  private busRequest(
    agentName: string,
    message: { task: string; payload: any },
    timeoutMs: number
  ): Promise<any> {
    const resultSubject = `result.${agentName}.${message.payload.jobId}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        sub.unsubscribe();
        reject(new Error(`Timeout after ${timeoutMs}ms: ${agentName}`));
      }, timeoutMs);

      let sub: ReturnType<typeof this.bus.subscribe>;
      sub = this.bus.subscribe(resultSubject, (data: any) => {
        clearTimeout(timer);
        sub.unsubscribe();
        resolve(data);
      });

      this.bus.publish(`agent.${agentName}`, {
        from: this.name,
        to: agentName,
        ...message,
        replyTo: resultSubject,   // agents read this and publish their result here
      }).catch((err: any) => {
        clearTimeout(timer);
        sub.unsubscribe();
        reject(err);
      });
    });
  }

  private logEvent(jobId: string, eventType: string, data: any): void {
    // Fire-and-forget — observability must never block the migration pipeline.
    console.log(`[observability] logEvent | jobId: ${jobId} | eventType: ${eventType}`);
    if (!this.observabilityClient) return;
    this.observabilityClient.callTool({
      name: 'record_event',
      arguments: {
        jobId,
        eventType,
        agent: 'selenium-migration-orchestrator',
        timestamp: new Date().toISOString(),
        data: JSON.stringify(data),
      },
    }).catch((error: any) => {
      const msg = typeof error?.message === 'string' ? error.message : String(error);
      if (!msg.includes('Tool not found')) {
        console.warn(`[orchestrator] logEvent failed (${eventType}):`, msg);
      }
    });
  }

  // ─── Message Handler ──────────────────────────────────────────────────────

  async handle(message: AgentMessage): Promise<any> {
    console.log(`[orchestrator] Received task: ${message.task}`);

    switch (message.task) {
      case 'migrate': {
        const { repoUrl, jobId } = message.payload ?? {};
        if (!repoUrl || !jobId) return { success: false, error: 'Missing required payload: repoUrl and jobId' };
        return this.startMigration(repoUrl, jobId);
      }
      case 'get-status': {
        const { jobId } = message.payload ?? {};
        if (!jobId) return { success: false, error: 'Missing required payload: jobId' };
        return this.getJobStatus(jobId);
      }
      case 'escalate': {
        const { jobId, reason } = message.payload ?? {};
        if (!jobId || !reason) return { success: false, error: 'Missing required payload: jobId and reason' };
        return this.escalateJob(jobId, reason);
      }
      default:
        return { success: false, error: `Unknown task: ${message.task}` };
    }
  }

  // ─── Step 4.1 – Send convertedFiles to selenium-output-validator ──────────

  private async startMigration(repoUrl: string, jobId: string): Promise<any> {
    // Pre-processing stub
    try {
      this.logEvent(jobId, 'preprocessing-started', { repoUrl });
      const repoAnalysis = {
        estimatedFileCount: null,
        languageSummary: null,
        note: 'Repo analysis agent not implemented; this is a stub.',
      };
      this.logEvent(jobId, 'preprocessing-complete', { repoAnalysis });
    } catch (e: any) {
      this.logEvent(jobId, 'preprocessing-error', { error: e?.message ?? String(e) });
    }

    console.log(`[orchestrator] Starting migration for job: ${jobId}`);

    const job: MigrationJob = {
      jobId,
      repoUrl,
      state: 'idle',
      startTime: new Date(),
      progress: { scanned: false, converted: false, validated: false },
    };
    this.jobs.set(jobId, job);

    try {
      this.logEvent(jobId, 'job-started', { repoUrl });

      // ── Step 1: Scan ────────────────────────────────────────────────────
      job.state = 'scanning';
      job.currentAgent = 'selenium-repo-scanner';
      await this.publishStateChange(jobId, 'scanning', {
        currentAgent: 'selenium-repo-scanner',
        progress: { scanned: false, converted: false, validated: false },
      });
      this.logEvent(jobId, 'scanning-started', {});
      await this.checkRateLimit(jobId, 'scan');

      console.log('[orchestrator] Sending message to selenium-repo-scanner...');
      const scanTimeoutMs = parseInt(process.env.SCAN_TIMEOUT_MS || '1000000', 10);
      const scanResult = await this.busRequest(
        'selenium-repo-scanner',
        { task: 'scan', payload: { repoUrl, jobId } },
        scanTimeoutMs
      );

      if (!scanResult?.success) {
        throw new Error(`Scanning failed: ${scanResult?.error ?? 'Unknown error'}`);
      }

      job.progress.scanned = true;
      this.logEvent(jobId, 'scanning-complete', { manifest: scanResult.data });

      const manifest = scanResult.data;
      if (!manifest || !Array.isArray(manifest.testFiles)) {
        throw new Error('Scanning failed: manifest.testFiles is missing or not an array');
      }

      // ── Step 2: Convert ─────────────────────────────────────────────────
      job.state = 'converting';
      job.currentAgent = 'selenium-playwright-converter';
      await this.publishStateChange(jobId, 'converting', {
        currentAgent: 'selenium-playwright-converter',
        progress: { scanned: true, converted: false, validated: false },
      });
      this.logEvent(jobId, 'conversion-started', {});
      await this.checkRateLimit(jobId, 'convert');

      const convertTimeoutMs = parseInt(process.env.CONVERT_TIMEOUT_MS || '900000', 10);

      // Write converter input to file for reference
try {
  const fs = await import('fs');
  const { join } = await import('path');
  const logsDir = join(process.cwd(), 'examples', 'logs');
  if (!fs.existsSync(logsDir)) {
    fs.mkdirSync(logsDir, { recursive: true });
  }
  const logPath = join(logsDir, `converter-input-${jobId}.json`);
  fs.writeFileSync(
    logPath,
    JSON.stringify(
      {
        jobId,
        parallelLimit: this.conversionParallelLimit,
        manifest,
      },
      null,
      2
    ),
    'utf-8'
  );
  console.log(`[orchestrator]  Wrote converter input to ${logPath}`);
} catch (e) {
  console.warn('[orchestrator] Failed to write converter input log:', e);
}

      const conversionResult = await this.busRequest(
        'selenium-playwright-converter',
        { task: 'convert', payload: { manifest, jobId, parallelLimit: this.conversionParallelLimit } },
        convertTimeoutMs
      );

      if (!conversionResult?.success) {
        throw new Error(`Conversion failed: ${conversionResult?.error ?? 'Unknown error'}`);
      }

      job.progress.converted = true;
      this.logEvent(jobId, 'conversion-complete', {});
      // Broadcast conversion-complete so the UI updates immediately before
      // the next busRequest (validation) blocks the event loop.
      await this.publishStateChange(jobId, 'converting', {
        progress: { scanned: true, converted: true, validated: false },
        conversionComplete: true,
      });

      // Guard: ensure convertedFiles is a non-empty array before proceeding
      const convertedFiles: any[] = conversionResult.data?.convertedFiles ?? [];
      if (!Array.isArray(convertedFiles) || convertedFiles.length === 0) {
        throw new Error('Conversion produced no output files — aborting validation step');
      }

      console.log(`[orchestrator] Conversion produced ${convertedFiles.length} files.`);
      console.log(
        `[orchestrator] File paths:`,
        convertedFiles.map((f: any) => ({ newPath: f.newPath, isScaffold: f.isScaffold }))
      );

      // ── Step 3: Validate (4.1 → 4.5) ────────────────────────────────────
      job.state = 'validating';
      job.currentAgent = 'selenium-output-validator';
      await this.publishStateChange(jobId, 'validating', {
        currentAgent: 'selenium-output-validator',
        progress: { scanned: true, converted: true, validated: false },
      });
      this.logEvent(jobId, 'validation-started', { fileCount: convertedFiles.length });
      await this.checkRateLimit(jobId, 'validate');

      // 4.1 — Orchestrator sends convertedFiles to selenium-output-validator
      const validateTimeoutMs = parseInt(process.env.VALIDATE_TIMEOUT_MS || '1000000', 10);
      const validationResult = await this.busRequest(
        'selenium-output-validator',
        { task: 'validate', payload: { convertedFiles, jobId } },
        validateTimeoutMs
      );

      if (!validationResult?.success) {
        throw new Error(`Validation failed: ${validationResult?.error ?? 'Unknown error'}`);
      }

      job.progress.validated = true;

      // 4.5 — Receive validation result from Validator
      const confidenceReport = validationResult.data as ConfidenceReport;
      this.logEvent(jobId, 'validation-complete', {
        overallConfidence: confidenceReport.overallConfidence,
        totalFiles: confidenceReport.totalFiles,
        lowConfidenceCount: confidenceReport.lowConfidenceFiles,
        escalatedItems: confidenceReport.lowConfidenceItems?.length ?? 0,
      });

      // 4.3/4.4 — Check for low-confidence items and escalate if needed
      const lowConfidenceItems = confidenceReport.lowConfidenceItems ?? [];
      if (lowConfidenceItems.length > 0) {
        job.state = 'escalated';
        console.warn(
          `[orchestrator] ${lowConfidenceItems.length} low-confidence file(s) require human review.`
        );
        this.logEvent(jobId, 'escalation-required', {
          count: lowConfidenceItems.length,
          items: lowConfidenceItems.map((i: ConfidenceReportItem) => ({
            file: i.file,
            confidence: i.confidence,
            issue: i.issue,
          })),
        });

        const escalatedResult = {
          success: true,
          jobId,
          state: 'escalated' as const,
          message: `Migration complete but ${lowConfidenceItems.length} file(s) require human review`,
          results: {
            ...conversionResult.data,
            confidenceReport,
          },
        };
        await this.publishMigrationResult(jobId, escalatedResult);
        return escalatedResult;
      }

      // All files high-confidence — complete
      job.state = 'complete';
      job.results = { ...conversionResult.data, confidenceReport };
      this.logEvent(jobId, 'job-complete', { overallConfidence: confidenceReport.overallConfidence });

      const completeResult = {
        success: true,
        jobId,
        state: 'complete' as const,
        message: 'Migration completed successfully',
        results: job.results,
      };
      await this.publishMigrationResult(jobId, completeResult);
      return completeResult;

    } catch (error: any) {
      job.state = 'error';
      job.error = error?.message ?? String(error);
      this.logEvent(jobId, 'job-error', { error: job.error });
      const errorResult = { success: false, jobId, state: 'error' as const, error: job.error };
      await this.publishMigrationResult(jobId, errorResult);
      return errorResult;
    }
  }

  // ─── Publish State Change (in-flight progress broadcasts) ──────────────────
  // server.ts subscribes to migration.state and updates jobStore in real time,
  // so /api/status can return the correct stage without a NATS round-trip.

  private async publishStateChange(
    jobId: string,
    state: MigrationState,
    extra: Record<string, any> = {}
  ): Promise<void> {
    try {
      await this.bus.publish('migration.state', { jobId, state, ...extra });
    } catch (err: any) {
      console.warn('[orchestrator] Failed to publish state change:', err?.message);
    }
  }

  // ─── Publish Result ───────────────────────────────────────────────────────

  private async publishMigrationResult(jobId: string, result: any): Promise<void> {
    try {
      await this.bus.publish('migration.results', { jobId, ...result });
      console.log(`[orchestrator] Published migration result for ${jobId} to migration.results`);
    } catch (err: any) {
      console.warn('[orchestrator] Failed to publish migration result:', err?.message ?? err);
    }
  }

  // ─── Status & Escalation ──────────────────────────────────────────────────

  private async getJobStatus(jobId: string): Promise<any> {
    const job = this.jobs.get(jobId);
    if (!job) return { success: false, error: `Job not found: ${jobId}` };
    return {
      success: true,
      jobId,
      state: job.state,
      currentAgent: job.currentAgent,
      progress: job.progress,
      startTime: job.startTime,
      error: job.error,
    };
  }

  private async escalateJob(jobId: string, reason: string): Promise<any> {
    const job = this.jobs.get(jobId);
    if (!job) return { success: false, error: `Job not found: ${jobId}` };
    job.state = 'escalated';
    this.logEvent(jobId, 'manual-escalation', { reason });
    return { success: true, jobId, message: 'Job escalated for manual review', reason };
  }
}

export default SeleniumMigrationOrchestrator;