import dotenv from 'dotenv';
import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

// FIX: Explicitly resolve .env from repo root (5 levels up from agent src/)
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

interface ConfidenceReport {
  totalFiles: number;
  highConfidenceFiles: number;
  lowConfidenceFiles: number;
  lowConfidenceItems: Array<{
    file: string;
    issue: string;
    confidence: number;
    recommendation: string;
  }>;
  overallConfidence: number;
  validationDate: string;
}

export class SeleniumOutputValidator extends Agent {
  private filesystemMcpClient: Client | null = null;
  private llmGatewayClient: Client | null = null;
  private observabilityClient: Client | null = null;
  private rateLimiterClient: Client | null = null;

  getCapabilities(): AgentCapability[] {
    return [
      {
        name: 'output-validation',
        description: 'Review and validate converted Playwright files',
        inputSchema: {
          type: 'object',
          properties: {
            convertedFiles: { type: 'array', description: 'Array of converted files' },
            jobId: { type: 'string', description: 'Job identifier' }
          },
          required: ['convertedFiles', 'jobId']
        }
      },
      {
        name: 'confidence-reporting',
        description: 'Generate confidence reports for converted files',
        inputSchema: {
          type: 'object',
          properties: {
            validationResults: { type: 'object', description: 'Validation results' }
          },
          required: ['validationResults']
        }
      }
    ];
  }

  getMCPServers(): string[] {
    return ['filesystem-mcp', 'llm-gateway', 'observability-logger', 'rate-limiter'];
  }

  getDescription(): string {
    return 'Specialist agent for validating converted Playwright files and generating confidence reports';
  }

  async start(): Promise<void> {
    await super.start(); // FIX: initialize bus before connectMCP
    await this.connectMCP();
  }

  private async connectMCP(): Promise<void> {
    // Connect to filesystem-mcp
    try {
      const filesystemMcpPath = join(__dirname, '../../../mcp-servers/filesystem-mcp/dist/index.js');
      const filesystemMcpTransport = new StdioClientTransport({
        command: 'node',
        args: [filesystemMcpPath],
      });

      this.filesystemMcpClient = new Client(
        { name: 'validator-filesystem-client', version: '1.0.0' },
        { capabilities: {} }
      );

      await this.filesystemMcpClient.connect(filesystemMcpTransport);
      console.log('✓ validator connected to filesystem-mcp');
    } catch (error) {
      console.warn('⚠ Could not connect to filesystem-mcp:', error);
    }

    // Connect to llm-gateway
    try {
      const llmGatewayPath = join(__dirname, '../../../mcp-servers/llm-gateway/dist/index.js');
      const llmGatewayTransport = new StdioClientTransport({
        command: 'node',
        args: [llmGatewayPath],
      });

      this.llmGatewayClient = new Client(
        { name: 'validator-llm-client', version: '1.0.0' },
        { capabilities: {} }
      );

      await this.llmGatewayClient.connect(llmGatewayTransport);
      console.log('✓ validator connected to llm-gateway');
    } catch (error) {
      console.warn('⚠ Could not connect to llm-gateway:', error);
    }

    // Connect to observability-logger
    try {
      const observabilityPath = join(__dirname, '../../../mcp-servers/observability-logger/dist/index.js');
      const observabilityTransport = new StdioClientTransport({
        command: 'node',
        args: [observabilityPath],
      });

      this.observabilityClient = new Client(
        { name: 'validator-observability-client', version: '1.0.0' },
        { capabilities: {} }
      );

      await this.observabilityClient.connect(observabilityTransport);
      console.log('✓ validator connected to observability-logger');
    } catch (error) {
      console.warn('⚠ observability-logger MCP not available:', error);
    }

    // Connect to rate-limiter
    try {
      const rateLimiterPath = join(__dirname, '../../../mcp-servers/rate-limiter/dist/index.js');
      const rateLimiterTransport = new StdioClientTransport({
        command: 'node',
        args: [rateLimiterPath],
      });

      this.rateLimiterClient = new Client(
        { name: 'validator-rate-limiter-client', version: '1.0.0' },
        { capabilities: {} }
      );

      await this.rateLimiterClient.connect(rateLimiterTransport);
      console.log('✓ validator connected to rate-limiter');
    } catch (error) {
      console.warn('⚠ rate-limiter MCP not available:', error);
    }
  }

  async handle(message: AgentMessage): Promise<any> {
    console.log(`[validator] Received task: ${message.task}`);

    if (message.task === 'validate') {
      return await this.validateConvertedFiles(message.payload.convertedFiles, message.payload.jobId);
    }

    if (message.task === 'generate-report') {
      return await this.generateConfidenceReport(message.payload.validationResults);
    }

    throw new Error(`Unknown task: ${message.task}`);
  }

  private async validateConvertedFiles(convertedFiles: any[], jobId: string): Promise<any> {
    console.log(`[validator] Validating ${convertedFiles.length} converted files in parallel...`);

    try {
      await this.logEvent(jobId, 'validation-started', { fileCount: convertedFiles.length });

      // FIX: Validate all files in parallel instead of sequentially
      const validationResults = await Promise.all(
        convertedFiles.map(async (file) => {
          await this.logEvent(jobId, 'file-validation-started', { file: file.newPath });
          const validation = await this.validateFile(file, jobId);
          await this.logEvent(jobId, 'file-validation-complete', {
            file: file.newPath,
            confidence: validation.confidence,
          });
          return validation;
        })
      );

      const lowConfidenceItems = validationResults
        .filter((v) => v.confidence < 0.8)
        .map((v) => ({
          file: v.file,
          issue: v.issues.join('; '),
          confidence: v.confidence,
          recommendation: v.recommendation,
        }));

      const report = await this.generateConfidenceReport({
        validationResults,
        lowConfidenceItems,
        totalFiles: convertedFiles.length,
      });

      await this.logEvent(jobId, 'validation-complete', {
        overallConfidence: report.overallConfidence,
        lowConfidenceCount: lowConfidenceItems.length,
      });

      return { success: true, data: report };
    } catch (error: any) {
      await this.logEvent(jobId, 'validation-error', { error: error.message });
      return { success: false, error: error.message };
    }
  }

  private async validateFile(file: any, jobId: string): Promise<any> {
    console.log(`[validator] Validating file: ${file.newPath}`);

    const issues: string[] = [];
    let confidence = 1.0;

    // Static checks — fast, no LLM needed
    if (!file.content || file.content.length === 0) {
      issues.push('Empty file content');
      confidence -= 0.3;
    }

    if (!file.content.includes('import') && !file.content.includes('require')) {
      issues.push('Missing imports');
      confidence -= 0.2;
    }

    if (!file.content.includes('test') && !file.content.includes('describe')) {
      issues.push('Missing test structure');
      confidence -= 0.3;
    }

    // LLM quality assessment (only if content looks valid)
    if (this.llmGatewayClient && file.content && file.content.length > 50) {
      try {
        const assessmentResult = await this.llmGatewayClient.callTool({
          name: 'reason',
          arguments: {
            prompt: `Assess the quality of this Playwright test code and identify any issues:\n\n${file.content.substring(0, 500)}...`,
          },
        });

        const assessmentContent = (assessmentResult.content as { type: string; text: string }[])[0];
        const assessment = JSON.parse(assessmentContent.text);

        if (assessment.issues && Array.isArray(assessment.issues)) {
          issues.push(...(assessment.issues as string[]));
          confidence -= 0.1;
        }
      } catch (error) {
        console.warn(`[validator] Could not assess code quality for ${file.newPath}:`, error);
      }
    }

    confidence = Math.max(0, Math.min(1, confidence));

    return {
      file: file.newPath,
      confidence,
      issues,
      recommendation: confidence < 0.8 ? 'Manual review recommended' : 'Ready for testing',
    };
  }

  private async generateConfidenceReport(validationData: any): Promise<ConfidenceReport> {
    const validationResults = validationData.validationResults || [];
    const lowConfidenceItems = validationData.lowConfidenceItems || [];
    const totalFiles = validationData.totalFiles || validationResults.length;

    const highConfidenceFiles = validationResults.filter((r: any) => r.confidence >= 0.8).length;
    const lowConfidenceFiles = validationResults.filter((r: any) => r.confidence < 0.8).length;

    const overallConfidence =
      validationResults.length > 0
        ? validationResults.reduce((sum: number, r: any) => sum + r.confidence, 0) / validationResults.length
        : 0;

    return {
      totalFiles,
      highConfidenceFiles,
      lowConfidenceFiles,
      lowConfidenceItems,
      overallConfidence,
      validationDate: new Date().toISOString(),
    };
  }

  private async logEvent(jobId: string, eventType: string, data: any): Promise<void> {
    if (!this.observabilityClient) {
      console.log(`[observability] ${eventType}:`, data);
      return;
    }

    try {
      await this.observabilityClient.callTool({
        name: 'record_event',
        arguments: {
          jobId,
          eventType,
          agent: 'selenium-output-validator',
          timestamp: new Date().toISOString(),
          data: JSON.stringify(data),
        },
      });
    } catch (error) {
      console.warn('Failed to log event:', error);
    }
  }
}

export default SeleniumOutputValidator;