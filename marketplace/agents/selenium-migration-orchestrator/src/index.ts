import 'dotenv/config.js';
import { Agent, AgentMessage } from '@agentic-marketplace/sdk';
import type { AgentCapability } from '@agentic-marketplace/registry';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { SeleniumRepoScanner } from '@agentic-marketplace/selenium-repo-scanner';
import { SeleniumPlaywrightConverter } from '@agentic-marketplace/selenium-playwright-converter';
import { SeleniumOutputValidator } from '@agentic-marketplace/selenium-output-validator';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// State machine for migration pipeline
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
  private llmGatewayClient: Client | null = null;
  private observabilityClient: Client | null = null;
  private rateLimiterClient: Client | null = null;
  private jobs: Map<string, MigrationJob> = new Map();

  constructor(name: string, bus: any, version: string = '1.0.0') {
    super(name, bus , version);
    console.log('[Orchestrator:constructor] bus argument:', bus);
    console.log('[Orchestrator:constructor] this.bus:', this.bus);
  }

  getCapabilities(): AgentCapability[] {
    return [
      {
        name: 'migration-orchestration',
        description: 'Coordinate Selenium to Playwright migration workflows',
        inputSchema: {
          type: 'object',
          properties: {
            repoUrl: { type: 'string', description: 'GitHub repository URL' },
            jobId: { type: 'string', description: 'Unique job identifier' }
          },
          required: ['repoUrl', 'jobId']
        }
      },
      {
        name: 'state-management',
        description: 'Manage migration pipeline state machine',
        inputSchema: {
          type: 'object',
          properties: {
            jobId: { type: 'string', description: 'Job identifier' }
          },
          required: ['jobId']
        }
      },
      {
        name: 'human-escalation',
        description: 'Handle escalation for manual review of low-confidence items',
        inputSchema: {
          type: 'object',
          properties: {
            jobId: { type: 'string', description: 'Job identifier' },
            reason: { type: 'string', description: 'Reason for escalation' }
          },
          required: ['jobId', 'reason']
        }
      }
    ];
  }

  getMCPServers(): string[] {
    return ['llm-gateway', 'observability-logger', 'rate-limiter'];
  }

  getDescription(): string {
    return 'Orchestrator agent that coordinates Selenium to Playwright migration workflows with state management and human escalation';
  }

  async start(): Promise<void> {
    await super.start();     // initializes bus, registry, tools
    await this.connectMCP(); // safe now
    this.logMCPConnections();
  }

  private logMCPConnections(): void {
    console.log('[Orchestrator MCP Connections]');
    console.log('llmGatewayClient:', this.llmGatewayClient ? 'connected' : 'NOT connected');
    console.log('observabilityClient:', this.observabilityClient ? 'connected' : 'NOT connected');
    console.log('rateLimiterClient:', this.rateLimiterClient ? 'connected' : 'NOT connected');
  }

  private async connectMCP(): Promise<void> {
    // Connect to llm-gateway MCP
    const llmGatewayPath = join(__dirname, '../../../mcp-servers/llm-gateway/dist/index.js');
    const llmGatewayTransport = new StdioClientTransport({
      command: 'node',
      args: [llmGatewayPath],
    });

    this.llmGatewayClient = new Client(
      { name: 'orchestrator-llm-client', version: '1.0.0' },
      { capabilities: {} }
    );

    try {
      await this.llmGatewayClient.connect(llmGatewayTransport);
      console.log('✓ orchestrator connected to llm-gateway MCP');
    } catch (error) {
      console.warn('⚠ Could not connect to llm-gateway MCP:', error);
    }

    // Connect to observability-logger MCP (if available)
    try {
      const observabilityPath = join(__dirname, '../../../mcp-servers/observability-logger/dist/index.js');
      const observabilityTransport = new StdioClientTransport({
        command: 'node',
        args: [observabilityPath],
      });

      this.observabilityClient = new Client(
        { name: 'orchestrator-observability-client', version: '1.0.0' },
        { capabilities: {} }
      );

      await this.observabilityClient.connect(observabilityTransport);
      console.log('✓ orchestrator connected to observability-logger MCP');
    } catch (error) {
      console.warn('⚠ observability-logger MCP not available:', error);
    }

    // Connect to rate-limiter MCP (if available)
    try {
      const rateLimiterPath = join(__dirname, '../../../mcp-servers/rate-limiter/dist/index.js');
      const rateLimiterTransport = new StdioClientTransport({
        command: 'node',
        args: [rateLimiterPath],
      });

      this.rateLimiterClient = new Client(
        { name: 'orchestrator-rate-limiter-client', version: '1.0.0' },
        { capabilities: {} }
      );

      await this.rateLimiterClient.connect(rateLimiterTransport);
      console.log('✓ orchestrator connected to rate-limiter MCP');
    } catch (error) {
      console.warn('⚠ rate-limiter MCP not available:', error);
    }
  }

  // ---------- Helpers ----------
  private async checkRateLimit(jobId: string, operation: string): Promise<void> {
    if (!this.rateLimiterClient) return;
    try {
      await this.rateLimiterClient.callTool({
        name: 'check_limit',
        arguments: {
          agent: 'selenium-migration-orchestrator',
          operation,
          jobId,
        },
      });
    } catch (err) {
      console.warn('[rate-limit] check failed:', err);
    }
  }

  private withTimeout<T>(p: Promise<T>, ms = 60000, label = 'operation'): Promise<T> {
    return Promise.race([
      p,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Timeout after ${ms}ms: ${label}`)), ms)
      )
    ]);
  }

  private async logEvent(jobId: string, eventType: string, data: any): Promise<void> {
    if (!this.observabilityClient) {
      console.log(`[observability] ${eventType}:`, data);
      return;
    }
    try {
      console.log(`[observability] logEvent called for jobId: ${jobId}, eventType: ${eventType}`);
      await this.observabilityClient.callTool({
          name: 'record_event',
        arguments: {
          jobId,
          eventType,
          agent: 'selenium-migration-orchestrator',
          timestamp: new Date().toISOString(),
          data: JSON.stringify(data),
        },
      });
    } catch (error: any) {
      const msg = typeof error?.message === 'string' ? error.message : String(error);
      if (msg.includes('Tool not found')) {
        console.log(`[observability-fallback:${eventType}]`, data, '| reason:', msg);
        return;
      }
      console.warn('Failed to log event:', error);
    }
  }
  // -----------------------------

  async handle(message: AgentMessage): Promise<any> {
    console.log(`[orchestrator] Received task: ${message.task}`);

    if (message.task === 'migrate') {
      const payload = message.payload ?? {};
      const { repoUrl, jobId } = payload;
      if (!repoUrl || !jobId) {
        return { success: false, error: 'Missing required payload: repoUrl and jobId' };
      }
      return await this.startMigration(repoUrl, jobId);
    }

    if (message.task === 'get-status') {
      const payload = message.payload ?? {};
      const { jobId } = payload;
      if (!jobId) {
        return { success: false, error: 'Missing required payload: jobId' };
      }
      return await this.getJobStatus(jobId);
    }

    if (message.task === 'escalate') {
      const payload = message.payload ?? {};
      const { jobId, reason } = payload;
      if (!jobId || !reason) {
        return { success: false, error: 'Missing required payload: jobId and reason' };
      }
      return await this.escalateJob(jobId, reason);
    }

    return { success: false, error: `Unknown task: ${message.task}` };
  }

  private async startMigration(repoUrl: string, jobId: string): Promise<any> {
    console.log(`[orchestrator] Starting migration for job: ${jobId}`);

    if (!repoUrl || !jobId) {
      return { success: false, error: 'repoUrl and jobId are required' };
    }

    const job: MigrationJob = {
      jobId,
      repoUrl,
      state: 'idle',
      startTime: new Date(),
      progress: { scanned: false, converted: false, validated: false },
    };

    this.jobs.set(jobId, job);

    try {
      await this.logEvent(jobId, 'job-started', { repoUrl });

      // Step 1: Scan repository
      job.state = 'scanning';
      job.currentAgent = 'selenium-repo-scanner';
      await this.logEvent(jobId, 'scanning-started', {});
      await this.checkRateLimit(jobId, 'scan');

      console.log('Sending message to selenium-repo-scanner...');
      const scanResult = await this.withTimeout(
        this.sendMessage('selenium-repo-scanner', {
          task: 'scan',
          payload: { repoUrl, jobId },
        }),
        120000,
        'scan (selenium-repo-scanner)'
      );

      if (!scanResult?.success) {
        throw new Error(`Scanning failed: ${scanResult?.error || 'Unknown error'}`);
      }

      job.progress.scanned = true;
      await this.logEvent(jobId, 'scanning-complete', { manifest: scanResult.data });

      // Defensive: Ensure manifest has testFiles array
      let manifest = scanResult.data;
      if (!manifest || !Array.isArray(manifest.testFiles)) {
        throw new Error('Conversion failed: manifest.testFiles is missing or not an array');
      }

      // Step 2: Convert code
      job.state = 'converting';
      job.currentAgent = 'selenium-playwright-converter';
      await this.logEvent(jobId, 'conversion-started', {});
      await this.checkRateLimit(jobId, 'convert');

      const conversionResult = await this.withTimeout(
        this.sendMessage('selenium-playwright-converter', {
          task: 'convert',
          payload: {
            manifest,
            jobId,
          },
        }),
        120000,
        'convert (selenium-playwright-converter)'
      );

      if (!conversionResult?.success) {
        throw new Error(`Conversion failed: ${conversionResult?.error || 'Unknown error'}`);
      }

      job.progress.converted = true;
      await this.logEvent(jobId, 'conversion-complete', {});

      // Step 3: Validate output
      job.state = 'validating';
      job.currentAgent = 'selenium-output-validator';
      await this.logEvent(jobId, 'validation-started', {});
      await this.checkRateLimit(jobId, 'validate');

      const validationResult = await this.withTimeout(
        this.sendMessage('selenium-output-validator', {
          task: 'validate',
          payload: {
            convertedFiles: conversionResult.data?.convertedFiles,
            jobId,
          },
        }),
        90000,
        'validate (selenium-output-validator)'
      );

      if (!validationResult?.success) {
        throw new Error(`Validation failed: ${validationResult?.error || 'Unknown error'}`);
      }

      job.progress.validated = true;
      await this.logEvent(jobId, 'validation-complete', { report: validationResult.data });

      // Escalation if low-confidence items exist
      if (validationResult.data?.lowConfidenceItems?.length > 0) {
        job.state = 'escalated';
        await this.logEvent(jobId, 'escalation-required', {
          count: validationResult.data.lowConfidenceItems.length,
        });
        return {
          success: true,
          jobId,
          state: 'escalated',
          message: 'Migration complete but requires human review for low-confidence items',
          results: {
            ...conversionResult.data,
            confidenceReport: validationResult.data,
          },
        };
      }

      // All steps complete
      job.state = 'complete';
      job.results = {
        ...conversionResult.data,
        confidenceReport: validationResult.data,
      };

      await this.logEvent(jobId, 'job-complete', {});

      return {
        success: true,
        jobId,
        state: 'complete',
        message: 'Migration completed successfully',
        results: job.results,
      };
    } catch (error: any) {
      job.state = 'error';
      job.error = error?.message || String(error);
      await this.logEvent(jobId, 'job-error', { error: job.error });

      return {
        success: false,
        jobId,
        state: 'error',
        error: job.error,
      };
    }
  }

  private async getJobStatus(jobId: string): Promise<any> {
    const job = this.jobs.get(jobId);
    if (!job) {
      return { success: false, error: `Job not found: ${jobId}` };
    }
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
    if (!job) {
      return { success: false, error: `Job not found: ${jobId}` };
    }
    job.state = 'escalated';
    await this.logEvent(jobId, 'manual-escalation', { reason });
    return { success: true, jobId, message: 'Job escalated for manual review', reason };
  }
}

export default SeleniumMigrationOrchestrator;