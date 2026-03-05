import 'dotenv/config.js';
import { Agent, AgentMessage } from '@agentic-marketplace/sdk';
import type { AgentCapability } from '@agentic-marketplace/registry';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

interface MigrationManifest {
  repoUrl: string;
  scanDate: string;
  testFiles: Array<{
    path: string;
    framework: string;
    testCount: number;
    intent: string;
  }>;
  summary: {
    totalFiles: number;
    totalTests: number;
    frameworks: string[];
  };
}

class SeleniumRepoScanner extends Agent {
  private githubMcpClient: Client | null = null;
  private filesystemMcpClient: Client | null = null;
  private llmGatewayClient: Client | null = null;
  private observabilityClient: Client | null = null;
  private rateLimiterClient: Client | null = null;

  constructor(
      name: string,
      bus: any,
      version: string = '1.0.0'
    ) {
      super(name, bus, version);
    }

  getCapabilities(): AgentCapability[] {
    return [
      {
        name: 'repo-scanning',
        description: 'Scan GitHub repositories for Selenium tests',
        inputSchema: {
          type: 'object',
          properties: {
            repoUrl: { type: 'string', description: 'GitHub repository URL' },
            jobId: { type: 'string', description: 'Job identifier' }
          },
          required: ['repoUrl', 'jobId']
        }
      },
      {
        name: 'test-extraction',
        description: 'Extract test structure and intent from Selenium test files',
        inputSchema: {
          type: 'object',
          properties: {
            filePath: { type: 'string', description: 'Path to test file' }
          },
          required: ['filePath']
        }
      }
    ];
  }

  getMCPServers(): string[] {
    return ['github-mcp', 'filesystem-mcp', 'llm-gateway', 'observability-logger', 'rate-limiter'];
  }

  getDescription(): string {
    return 'Specialist agent for scanning GitHub repositories and extracting Selenium test structure';
  }

  async start(): Promise<void> {
    await super.start();
    await this.connectMCP();
    this.logMCPConnections();
  }

  private logMCPConnections(): void {
    console.log('[RepoScanner MCP Connections]');
    console.log('githubMcpClient:', this.githubMcpClient ? 'connected' : 'NOT connected');
    console.log('filesystemMcpClient:', this.filesystemMcpClient ? 'connected' : 'NOT connected');
    console.log('llmGatewayClient:', this.llmGatewayClient ? 'connected' : 'NOT connected');
    console.log('observabilityClient:', this.observabilityClient ? 'connected' : 'NOT connected');
    console.log('rateLimiterClient:', this.rateLimiterClient ? 'connected' : 'NOT connected');
  }

  private async connectMCP(): Promise<void> {
    // Connect to github-mcp
    try {
      const githubMcpPath = join(__dirname, '../../../mcp-servers/github-mcp/dist/index.js');
      const githubMcpTransport = new StdioClientTransport({
        command: 'node',
        args: [githubMcpPath],
        // FIX: Pass environment variables so GITHUB_TOKEN reaches the MCP server process
        env: {
          ...process.env,
          GITHUB_TOKEN: process.env.GITHUB_TOKEN ?? '',
        },
      });

      this.githubMcpClient = new Client(
        {
          name: 'repo-scanner-github-client',
          version: '1.0.0',
        },
        {
          capabilities: {},
        }
      );

      await this.githubMcpClient.connect(githubMcpTransport);
      console.log('✓ repo-scanner connected to github-mcp');
    } catch (error) {
      console.warn('⚠ Could not connect to github-mcp:', error);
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
          name: 'repo-scanner-filesystem-client',
          version: '1.0.0',
        },
        {
          capabilities: {},
        }
      );

      await this.filesystemMcpClient.connect(filesystemMcpTransport);
      console.log('✓ repo-scanner connected to filesystem-mcp');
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
          name: 'repo-scanner-llm-client',
          version: '1.0.0',
        },
        {
          capabilities: {},
        }
      );

      await this.llmGatewayClient.connect(llmGatewayTransport);
      console.log('✓ repo-scanner connected to llm-gateway');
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
          name: 'repo-scanner-observability-client',
          version: '1.0.0',
        },
        {
          capabilities: {},
        }
      );

      await this.observabilityClient.connect(observabilityTransport);
      console.log('✓ repo-scanner connected to observability-logger');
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
          name: 'repo-scanner-rate-limiter-client',
          version: '1.0.0',
        },
        {
          capabilities: {},
        }
      );

      await this.rateLimiterClient.connect(rateLimiterTransport);
      console.log('✓ repo-scanner connected to rate-limiter');
    } catch (error) {
      console.warn('⚠ rate-limiter MCP not available:', error);
    }
  }

  async handle(message: AgentMessage): Promise<any> {
    console.log('[scanner] Received message:', message);
    console.log(`[repo-scanner] Received task: ${message.task}`);

    if (message.task === 'scan') {
      const { repoUrl, jobId } = message.payload;
      return await this.scanRepository(repoUrl, jobId);
    }

    if (message.task === 'extract') {
      return await this.extractTestStructure(message.payload.filePath);
    }

    throw new Error(`Unknown task: ${message.task}`);
  }

  // FIX: Helper to wrap any MCP tool call with a timeout
  private async callToolWithTimeout(
    client: Client,
    toolName: string,
    args: Record<string, unknown>,
    timeoutMs: number = 30000
  ): Promise<any> {
    return Promise.race([
      client.callTool({ name: toolName, arguments: args }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`Tool call '${toolName}' timed out after ${timeoutMs}ms`)), timeoutMs)
      ),
    ]);
  }

  private async scanRepository(repoUrl: string, jobId: string): Promise<any> {
    console.log(`[repo-scanner] Scanning repository: ${repoUrl}`);

    // FIX: Log token presence upfront for easier diagnostics
    console.log(`[scanner] GITHUB_TOKEN present: ${!!process.env.GITHUB_TOKEN}`);

    try {
      // Check rate limit before cloning
      await this.checkRateLimit(jobId, 'github-clone');

      // Clone repository via github-mcp
      if (!this.githubMcpClient) {
        throw new Error('github-mcp not connected');
      }

      await this.logEvent(jobId, 'clone-started', { repoUrl });

      console.log('[scanner] Calling clone_repo...');

      // FIX: Wrap clone_repo in a timeout (60s — cloning can be slow)
      const cloneResult = await this.callToolWithTimeout(
        this.githubMcpClient,
        'clone_repo',
        {
          url: repoUrl,
          targetPath: `/tmp/selenium-migration-${jobId}`,
        },
        60000
      );

      console.log('[scanner] clone_repo returned');

      const cloneContent = (cloneResult.content as { type: string; text: string }[])[0];
      const cloneData = JSON.parse(cloneContent.text);

      if (!cloneData.success) {
        throw new Error(`Failed to clone repository: ${cloneData.error}`);
      }

      await this.logEvent(jobId, 'clone-complete', {});

      // Get file tree
      await this.logEvent(jobId, 'file-tree-scan-started', {});

      console.log('[scanner] Calling get_file_tree...');

      // FIX: Wrap get_file_tree in a timeout (30s)
      const fileTreeResult = await this.callToolWithTimeout(
        this.githubMcpClient,
        'get_file_tree',
        { path: cloneData.path },
        30000
      );

      console.log('[scanner] get_file_tree returned');

      const fileTreeContent = (fileTreeResult.content as { type: string; text: string }[])[0];
      const fileTreeData = JSON.parse(fileTreeContent.text);

      await this.logEvent(jobId, 'file-tree-scan-complete', {});

      // Identify Selenium test files and extract structure
      const manifest = await this.buildMigrationManifest(
        repoUrl,
        fileTreeData.files,
        jobId
      );

      await this.logEvent(jobId, 'manifest-generated', { manifest });

      return {
        success: true,
        data: manifest,
      };
    } catch (error: any) {
      console.error(`[scanner] scanRepository error: ${error.message}`);
      await this.logEvent(jobId, 'scan-error', { error: error.message });
      return {
        success: false,
        error: error.message,
      };
    }
  }

  private async extractTestStructure(filePath: string): Promise<any> {
    console.log(`[repo-scanner] Extracting test structure from: ${filePath}`);

    try {
      if (!this.filesystemMcpClient) {
        throw new Error('filesystem-mcp not connected');
      }

      // Read file contents
      const readResult = await this.callToolWithTimeout(
        this.filesystemMcpClient,
        'read_file',
        { path: filePath },
        15000
      );

      const readContent = (readResult.content as { type: string; text: string }[])[0];
      const fileContent = JSON.parse(readContent.text);

      // Use LLM to extract test intent
      if (!this.llmGatewayClient) {
        throw new Error('llm-gateway not connected');
      }

      const intentResult = await this.callToolWithTimeout(
        this.llmGatewayClient,
        'reason',
        {
          prompt: `Analyze this Selenium test file and extract the test intent and structure:\n\n${fileContent.content}`,
        },
        30000
      );

      const intentContent = (intentResult.content as { type: string; text: string }[])[0];
      const intentData = JSON.parse(intentContent.text);

      return {
        success: true,
        data: {
          filePath,
          intent: intentData.content || intentData,
          framework: 'selenium',
        },
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
      };
    }
  }

  private async buildMigrationManifest(
    repoUrl: string,
    files: Array<{ path: string; type: string; size?: number }>,
    jobId: string
  ): Promise<MigrationManifest> {
    // Filter for Selenium test files (by extension and content)
    const testFiles = files.filter((f) =>
      f.type === 'file' &&
      (f.path.endsWith('.java') || f.path.endsWith('.py') || f.path.endsWith('.js') || f.path.endsWith('.ts')) &&
      (f.path.toLowerCase().includes('selenium') || f.path.toLowerCase().includes('test') || f.path.toLowerCase().includes('spec'))
    );

    const testFileResults = [];
    let totalTests = 0;

    for (const file of testFiles) {
      // Read file content
      let fileContent = '';
      try {
        if (this.filesystemMcpClient) {
          const readResult = await this.callToolWithTimeout(
            this.filesystemMcpClient,
            'read_file',
            { path: file.path },
            15000
          );
          const readContent = (readResult.content as { type: string; text: string }[])[0];
          const fileData = JSON.parse(readContent.text);
          fileContent = fileData.content;
        }
      } catch (e) {
        fileContent = '';
      }

      // Use LLM to extract test cases and intent
      let testCount = 0;
      let intent = '';
      try {
        if (this.llmGatewayClient && fileContent) {
          const intentResult = await this.callToolWithTimeout(
            this.llmGatewayClient,
            'reason',
            {
              prompt: `Analyze this Selenium test file and extract:\n- The number of test cases\n- The names of the test cases\n- The overall intent of the file\nReturn a JSON object with keys: testCount, testNames, intent.\n\nFile content:\n${fileContent}`,
            },
            30000
          );
          const intentContent = (intentResult.content as { type: string; text: string }[])[0];
          const intentData = JSON.parse(intentContent.text);
          testCount = intentData.testCount || 0;
          intent = intentData.intent || '';
          totalTests += testCount;
        }
      } catch (e) {
        testCount = 0;
        intent = '';
      }

      testFileResults.push({
        path: file.path,
        framework: 'selenium',
        testCount,
        intent,
      });
    }

    const manifest: MigrationManifest = {
      repoUrl,
      scanDate: new Date().toISOString(),
      testFiles: testFileResults,
      summary: {
        totalFiles: testFileResults.length,
        totalTests,
        frameworks: ['selenium'],
      },
    };

    return manifest;
  }

  private async checkRateLimit(jobId: string, operation: string): Promise<void> {
    if (!this.rateLimiterClient) {
      return;
    }

    try {
      await this.rateLimiterClient.callTool({
        name: 'check_limit',
        arguments: {
          agent: 'selenium-repo-scanner',
          operation,
          jobId,
        },
      });
    } catch (error) {
      console.warn('Rate limit check failed:', error);
    }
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
          agent: 'selenium-repo-scanner',
          timestamp: new Date().toISOString(),
          data: JSON.stringify(data),
        },
      });
    } catch (error) {
      console.warn('Failed to log event:', error);
    }
  }
}

export { SeleniumRepoScanner };