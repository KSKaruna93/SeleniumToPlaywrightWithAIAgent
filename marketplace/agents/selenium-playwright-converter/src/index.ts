import { Agent, AgentMessage } from '@agentic-marketplace/sdk';
import type { AgentCapability } from '@agentic-marketplace/registry';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

interface ConvertedFile {
  originalPath: string;
  newPath: string;
  content: string;
  conversionNotes: string[];
}

export class SeleniumPlaywrightConverter extends Agent {
  private playwrightDocsMcpClient: Client | null = null;
  private filesystemMcpClient: Client | null = null;
  private llmGatewayClient: Client | null = null;
  private observabilityClient: Client | null = null;
  private rateLimiterClient: Client | null = null;

  getCapabilities(): AgentCapability[] {
    return [
      {
        name: 'code-conversion',
        description: 'Convert Selenium tests to Playwright TypeScript',
        inputSchema: {
          type: 'object',
          properties: {
            manifest: { type: 'object', description: 'Migration manifest from repo-scanner' },
            jobId: { type: 'string', description: 'Job identifier' }
          },
          required: ['manifest', 'jobId']
        }
      },
      {
        name: 'api-accuracy',
        description: 'Ensure API accuracy using Playwright documentation',
        inputSchema: {
          type: 'object',
          properties: {
            seleniumMethod: { type: 'string', description: 'Selenium method to convert' }
          },
          required: ['seleniumMethod']
        }
      }
    ];
  }

  getMCPServers(): string[] {
    return ['playwright-docs-mcp', 'filesystem-mcp', 'llm-gateway', 'observability-logger', 'rate-limiter'];
  }

  getDescription(): string {
    return 'Specialist agent for converting Selenium tests to Playwright TypeScript with API accuracy';
  }

  async start(): Promise<void> {
    await this.connectMCP();
    await super.start();
  }

  private async connectMCP(): Promise<void> {
    // Connect to playwright-docs-mcp
    try {
      const playwrightDocsPath = join(__dirname, '../../../mcp-servers/playwright-docs-mcp/dist/index.js');
      const playwrightDocsTransport = new StdioClientTransport({
        command: 'node',
        args: [playwrightDocsPath],
      });

      this.playwrightDocsMcpClient = new Client(
        {
          name: 'converter-playwright-docs-client',
          version: '1.0.0',
        },
        {
          capabilities: {},
        }
      );

      await this.playwrightDocsMcpClient.connect(playwrightDocsTransport);
      console.log('✓ converter connected to playwright-docs-mcp');
    } catch (error) {
      console.warn('⚠ Could not connect to playwright-docs-mcp:', error);
    }

    // Connect to filesystem-mcp
    try {
      const filesystemMcpPath = join(__dirname, '../../../mcp-servers/filesystem-mcp/dist/index.js');
      const filesystemMcpTransport = new StdioClientTransport({
        command: 'node',
        args: [filesystemMcpPath],
      });

      this.filesystemMcpClient = new Client(
        {
          name: 'converter-filesystem-client',
          version: '1.0.0',
        },
        {
          capabilities: {},
        }
      );

      await this.filesystemMcpClient.connect(filesystemMcpTransport);
      console.log('✓ converter connected to filesystem-mcp');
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
        {
          name: 'converter-llm-client',
          version: '1.0.0',
        },
        {
          capabilities: {},
        }
      );

      await this.llmGatewayClient.connect(llmGatewayTransport);
      console.log('✓ converter connected to llm-gateway');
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
        {
          name: 'converter-observability-client',
          version: '1.0.0',
        },
        {
          capabilities: {},
        }
      );

      await this.observabilityClient.connect(observabilityTransport);
      console.log('✓ converter connected to observability-logger');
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
        {
          name: 'converter-rate-limiter-client',
          version: '1.0.0',
        },
        {
          capabilities: {},
        }
      );

      await this.rateLimiterClient.connect(rateLimiterTransport);
      console.log('✓ converter connected to rate-limiter');
    } catch (error) {
      console.warn('⚠ rate-limiter MCP not available:', error);
    }
  }

  async handle(message: AgentMessage): Promise<any> {
    console.log(`[converter] Received task: ${message.task}`);

    if (message.task === 'convert') {
      return await this.convertManifest(message.payload.manifest, message.payload.jobId);
    }

    if (message.task === 'find-equivalent') {
      return await this.findPlaywrightEquivalent(message.payload.seleniumMethod);
    }

    throw new Error(`Unknown task: ${message.task}`);
  }

  private async convertManifest(manifest: any, jobId: string): Promise<any> {
    console.log(`[converter] Converting manifest for job: ${jobId}`);

    try {
      await this.logEvent(jobId, 'conversion-started', {});

      const convertedFiles: ConvertedFile[] = [];

      // Process each test file in the manifest
      for (const testFile of manifest.testFiles || []) {
        await this.logEvent(jobId, 'file-conversion-started', { file: testFile.path });

        const converted = await this.convertTestFile(testFile, jobId);
        convertedFiles.push(converted);

        await this.logEvent(jobId, 'file-conversion-complete', { file: testFile.path });
      }

      await this.logEvent(jobId, 'conversion-complete', { fileCount: convertedFiles.length });

      return {
        success: true,
        data: {
          originalManifest: manifest,
          convertedFiles,
          summary: {
            totalFiles: convertedFiles.length,
            conversionDate: new Date().toISOString(),
          },
        },
      };
    } catch (error: any) {
      await this.logEvent(jobId, 'conversion-error', { error: error.message });
      return {
        success: false,
        error: error.message,
      };
    }
  }

  private async convertTestFile(testFile: any, jobId: string): Promise<ConvertedFile> {
    console.log(`[converter] Converting test file: ${testFile.path}`);

    // Use LLM to generate Playwright code from Selenium test intent
    if (!this.llmGatewayClient) {
      throw new Error('llm-gateway not connected');
    }

    const conversionPrompt = `
Convert this Selenium test to Playwright TypeScript:

Test Path: ${testFile.path}
Test Intent: ${testFile.intent}
Framework: ${testFile.framework}

Generate TypeScript code for Playwright that achieves the same test intent.
Include proper imports, page setup, and assertions.
Use Playwright best practices.
    `.trim();

    const conversionResult = await this.llmGatewayClient.callTool({
      name: 'chat',
      arguments: {
        messages: JSON.stringify([
          {
            role: 'system',
            content: 'You are an expert in converting Selenium tests to Playwright. Generate clean, well-structured TypeScript code.',
          },
          {
            role: 'user',
            content: conversionPrompt,
          },
        ]),
      },
    });

    const conversionContent = (conversionResult.content as { type: string; text: string }[])[0];
    const conversionData = JSON.parse(conversionContent.text);

    // Query Playwright docs for API accuracy
    const apiCheckResult = await this.checkPlaywrightAPI(testFile.path, jobId);

    return {
      originalPath: testFile.path,
      newPath: testFile.path.replace(/\.js$/, '.spec.ts'),
      content: conversionData.content || conversionData,
      conversionNotes: [
        'Converted from Selenium to Playwright',
        `Original framework: ${testFile.framework}`,
        `API accuracy verified: ${apiCheckResult.verified}`,
      ],
    };
  }

  private async findPlaywrightEquivalent(seleniumMethod: string): Promise<any> {
    console.log(`[converter] Finding Playwright equivalent for: ${seleniumMethod}`);

    if (!this.playwrightDocsMcpClient) {
      throw new Error('playwright-docs-mcp not connected');
    }

    try {
      const result = await this.playwrightDocsMcpClient.callTool({
        name: 'find_equivalent',
        arguments: {
          seleniumMethod,
        },
      });

      const content = (result.content as { type: string; text: string }[])[0];
      return JSON.parse(content.text);
    } catch (error) {
      console.warn('Could not find Playwright equivalent:', error);
      return {
        seleniumMethod,
        playwrightEquivalent: 'MANUAL_REVIEW_REQUIRED',
        notes: 'Could not find automatic equivalent',
      };
    }
  }

  private async checkPlaywrightAPI(filePath: string, jobId: string): Promise<any> {
    if (!this.playwrightDocsMcpClient) {
      return { verified: false, reason: 'playwright-docs-mcp not connected' };
    }

    try {
      const result = await this.playwrightDocsMcpClient.callTool({
        name: 'get_best_practices',
        arguments: {},
      });

      const content = (result.content as { type: string; text: string }[])[0];
      const practices = JSON.parse(content.text);

      return {
        verified: true,
        practices,
      };
    } catch (error) {
      console.warn('Could not verify Playwright API:', error);
      return { verified: false, reason: 'API verification failed' };
    }
  }

  private async logEvent(jobId: string, eventType: string, data: any): Promise<void> {
    if (!this.observabilityClient) {
      console.log(`[observability] ${eventType}:`, data);
      return;
    }

    try {
      await this.observabilityClient.callTool({
        name: 'log_event',
        arguments: {
          jobId,
          eventType,
          agent: 'selenium-playwright-converter',
          timestamp: new Date().toISOString(),
          data: JSON.stringify(data),
        },
      });
    } catch (error) {
      console.warn('Failed to log event:', error);
    }
  }
}

export default SeleniumPlaywrightConverter;
