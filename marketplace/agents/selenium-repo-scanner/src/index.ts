import dotenv from 'dotenv';
import { dirname, join, resolve, relative } from 'path';
import { fileURLToPath } from 'url';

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
import {
  ANALYZE_SELENIUM_TEST_PROMPT,
  getAnalyzeSeleninumTestPrompt,
  getAnalyzeSeleniumUtilityPrompt,
  getAnalyzeSeleniumSourcePrompt,
  getAnalyzeSeleniumConfigPrompt,
  getAnalyzeConversionFeasibilityPrompt,
} from './prompts.js';

interface MigrationManifest {
  repoUrl: string;
  scanDate: string;
  testFiles: Array<{
    path: string;
    framework: string;
    testCount: number;
    testNames: string[];
    intent: string;
    content: string;
    annotations: {
      beforeAll: string[];
      afterAll: string[];
      beforeEach: string[];
      afterEach: string[];
      testAnnotations: string[];
      groups: string[];
      dataProviders: string[];
    };
    locators: Array<{ strategy: string; value: string; context: string }>;
    actions: string[];
    assertions: Array<{ type: string; description: string }>;
    waits: Array<{ type: string; condition: string; timeoutSeconds: number }>;
    browserInteractions: Array<{ type: string; detail: string }>;
    pageObjectsUsed: string[];
    testDataSources: Array<{ type: string; detail: string }>;
    imports: Array<{ module: string; items: string[] }>;
    baseClass: string | null;
    parallelConfig: { enabled: boolean; threadCount: number | null; scope: string | null };
    metadata: { size: number; directory: string; fileName: string; extension: string };
  }>;

  utilityFiles: Array<{
    path: string;
    type: string;
    seleniumbUsage: string;
    dependencies: string[];
    content: string;
    imports: Array<{ module: string; items: string[] }>;
    pageObjectDetails: any | null;
    driverManagerDetails: any | null;
    playwrightEquivalent: string;
    conversion: {
      required: boolean;
      reason: string;
      scope?: string;
      confidence?: number;
    };
    metadata: {
      size: number;
      directory: string;
      fileName: string;
      extension: string;
    };
  }>;

  sourceFiles: Array<{
    path: string;
    type: string;
    seleniumbUsage: string;
    dependencies: string[];
    content: string;
    imports: Array<{ module: string; items: string[] }>;
    conversion: {
      required: boolean;
      reason: string;
      scope?: string;
      confidence?: number;
    };
    metadata: {
      size: number;
      directory: string;
      fileName: string;
      extension: string;
    };
  }>;

  configFiles: Array<{
    path: string;
    type: string;
    purpose: string;
    content: string;
    buildTool: string | null;
    testFramework: string;
    testFrameworkVersion: string | null;
    seleniumVersion: string | null;
    javaVersion: string | null;
    dependencies: Array<{ groupId: string; artifactId: string; version: string }>;
    suiteConfig: any | null;
    baseUrl: string | null;
    reportingConfig: string | null;
    screenshotOnFailure: boolean;
    environmentVariables: string[];
    seleniumPatterns?: {
      browserSetupPatterns?: string[];
      waitStrategies?: string[];
      driverConfiguration?: string[];
      migrationNotes?: string[];
    };
    metadata: {
      size: number;
      directory: string;
      fileName: string;
      extension: string;
    };
  }>;

  fileGraph: {
    nodes: Array<{
      path: string;
      type: 'test' | 'utility' | 'source' | 'config';
      fileType: string;
    }>;
    edges: Array<{
      from: string;
      to: string;
      type: 'import' | 'require' | 'config-ref';
      items?: string[];
    }>;
  };

  summary: {
    totalFiles: number;
    totalTests: number;
    testFileCount: number;
    utilityFileCount: number;
    sourceFileCount: number;
    configFileCount: number;
    frameworks: string[];
    buildTool: string | null;
    testFramework: string | null;
    baseUrl: string | null;
    reportingConfig: string | null;
    dependencyStats?: {
      totalDependencies: number;
      maxDepth: number;
      circularDependencies: string[][];
      orphanedFiles: string[];
    };
  };
}

class SeleniumRepoScanner extends Agent {
  private githubMcpClient: Client | null = null;
  private filesystemMcpClient: Client | null = null;
  private llmGatewayClient: Client | null = null;
  private observabilityClient: Client | null = null;
  private rateLimiterClient: Client | null = null;

  constructor(name: string, bus: any, version: string = '1.0.0') {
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
            jobId: { type: 'string', description: 'Job identifier' },
          },
          required: ['repoUrl', 'jobId'],
        },
      },
      {
        name: 'test-extraction',
        description: 'Extract test structure and intent from Selenium test files',
        inputSchema: {
          type: 'object',
          properties: {
            filePath: { type: 'string', description: 'Path to test file' },
          },
          required: ['filePath'],
        },
      },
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
        env: {
          ...process.env,
          GITHUB_TOKEN: process.env.GITHUB_TOKEN ?? '',
        },
      });
      this.githubMcpClient = new Client(
        { name: 'repo-scanner-github-client', version: '1.0.0' },
        { capabilities: {} }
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
        { name: 'repo-scanner-filesystem-client', version: '1.0.0' },
        { capabilities: {} }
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
        { name: 'repo-scanner-llm-client', version: '1.0.0' },
        { capabilities: {} }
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
        { name: 'repo-scanner-observability-client', version: '1.0.0' },
        { capabilities: {} }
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
        { name: 'repo-scanner-rate-limiter-client', version: '1.0.0' },
        { capabilities: {} }
      );
      await this.rateLimiterClient.connect(rateLimiterTransport);
      console.log('✓ repo-scanner connected to rate-limiter');
    } catch (error) {
      console.warn('⚠ rate-limiter MCP not available:', error);
    }
  }

  async handle(message: AgentMessage): Promise<any> {
    console.log(`[repo-scanner] Received task: ${message.task}`);

    let result: any;

    if (message.task === 'scan') {
      const { repoUrl, jobId } = message.payload;
      result = await this.scanRepository(repoUrl, jobId);
    } else if (message.task === 'extract') {
      result = await this.extractTestStructure(message.payload.filePath);
    } else {
      throw new Error(`Unknown task: ${message.task}`);
    }

    // Publish result to replyTo subject when called via orchestrator busRequest()
    const replyTo: string | undefined = (message as any).replyTo;
    if (replyTo) {
      try {
        await (this as any).bus.publish(replyTo, result);
        console.log(`[scanner] Published result to ${replyTo}`);
      } catch (err: any) {
        console.warn(`[scanner] Failed to publish to replyTo ${replyTo}:`, err?.message);
      }
    }

    return result;
  }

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
    console.log(`[scanner] GITHUB_TOKEN present: ${!!process.env.GITHUB_TOKEN}`);

    try {
      await this.checkRateLimit(jobId, 'github-clone');

      if (!this.githubMcpClient) {
        throw new Error('github-mcp not connected');
      }

      await this.logEvent(jobId, 'clone-started', { repoUrl });

      console.log('[scanner] Calling clone_repo...');
      const cloneResult = await this.callToolWithTimeout(
        this.githubMcpClient,
        'clone_repo',
        { url: repoUrl, targetPath: `/tmp/selenium-migration-${jobId}` },
        60000
      );
      console.log('[scanner] clone_repo returned');

      const cloneContent = (cloneResult.content as { type: string; text: string }[])[0];
      const cloneData = JSON.parse(cloneContent.text);

      if (!cloneData.success) {
        throw new Error(`Failed to clone repository: ${cloneData.error}`);
      }

      await this.logEvent(jobId, 'clone-complete', {});
      await this.logEvent(jobId, 'file-tree-scan-started', {});

      console.log('[scanner] Calling get_file_tree...');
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

      const manifest = await this.buildMigrationManifest(repoUrl, fileTreeData.files, jobId, cloneData.path);

      await this.logEvent(jobId, 'manifest-generated', { manifest });

      // Write manifest to examples/logs/manifest-jobId.txt as JSON string
      try {
        const fs = await import('fs');
        const logsDir = join(process.cwd(), 'examples', 'logs');
        if (!fs.existsSync(logsDir)) {
          fs.mkdirSync(logsDir, { recursive: true });
        }
        const logPath = join(logsDir, `manifest-${jobId}.txt`);
        fs.writeFileSync(logPath, JSON.stringify(manifest, null, 2), 'utf-8');
        console.log(`[scanner] Wrote migration manifest to ${logPath}`);
      } catch (e) {
        console.warn('[scanner] Failed to write migration manifest log:', e);
      }

      return { success: true, data: manifest };
    } catch (error: any) {
      console.error(`[scanner] scanRepository error: ${error.message}`);
      await this.logEvent(jobId, 'scan-error', { error: error.message });
      return { success: false, error: error.message };
    }
  }

  private async extractTestStructure(filePath: string): Promise<any> {
    console.log(`[repo-scanner] Extracting test structure from: ${filePath}`);

    try {
      if (!this.filesystemMcpClient) throw new Error('filesystem-mcp not connected');

      const readResult = await this.callToolWithTimeout(
        this.filesystemMcpClient, 'read_file', { path: filePath }, 15000
      );
      const readContent = (readResult.content as { type: string; text: string }[])[0];
      const fileContent = JSON.parse(readContent.text);

      if (!this.llmGatewayClient) throw new Error('llm-gateway not connected');

      const intentResult = await this.callToolWithTimeout(
        this.llmGatewayClient,
        'reason',
        { prompt: `Analyze this Selenium test file and extract the test intent and structure:\n\n${fileContent.content}` },
        30000
      );
      const intentContent = (intentResult.content as { type: string; text: string }[])[0];
      const intentData = JSON.parse(intentContent.text);

      return {
        success: true,
        data: { filePath, intent: intentData.content || intentData, framework: 'selenium' },
      };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }

  // ─── File Categorization Helpers ────────────────────────────────────────────

  private isCodeFile(path: string): boolean {
    const supportedExtensions = ['.java', '.py', '.js', '.ts', '.jsx', '.tsx', '.cs'];
    return supportedExtensions.some(ext => path.toLowerCase().endsWith(ext));
  }

  private isConfigFile(path: string): boolean {
    const lowerPath = path.toLowerCase();
    const fileName = path.split('/').pop()?.toLowerCase() || '';

    if (
      fileName === 'pom.xml' ||
      fileName === 'build.gradle' ||
      fileName === 'build.gradle.kts' ||
      fileName === 'package.json' ||
      fileName === 'requirements.txt' ||
      fileName === 'setup.py' ||
      fileName === 'Rakefile' ||
      fileName === 'Gemfile'
    ) return true;

    if (
      fileName === 'testng.xml' ||
      fileName === 'junit.properties' ||
      fileName === 'pytest.ini' ||
      fileName === 'tox.ini' ||
      fileName === 'karma.conf.js' ||
      fileName === 'jest.config.js' ||
      fileName === 'mocha.opts'
    ) return true;

    if (
      (lowerPath.includes('selenium') && (lowerPath.includes('.properties') || lowerPath.includes('.xml') || lowerPath.includes('.conf'))) ||
      fileName === '.env' ||
      fileName === '.env.example' ||
      fileName === 'config.properties' ||
      fileName === 'webdriver.properties'
    ) return true;

    return false;
  }

  private categorizeFile(path: string): 'test' | 'utility' | 'source' | 'config' | 'unknown' {
    const lowerPath = path.toLowerCase();

    if (this.isConfigFile(path)) return 'config';

    if (lowerPath.includes('test') || lowerPath.includes('spec') || lowerPath.includes('selenium')) {
      if (lowerPath.includes('base') && lowerPath.includes('test')) return 'utility';
      return 'test';
    }

    if (
      lowerPath.includes('pageobject') ||
      lowerPath.includes('page-object') ||
      lowerPath.includes('pagefactory') ||
      lowerPath.includes('basepage') ||
      lowerPath.includes('helper') ||
      lowerPath.includes('util') ||
      lowerPath.includes('constant') ||
      lowerPath.includes('fixture') ||
      lowerPath.includes('driver') ||
      lowerPath.includes('listener') ||
      lowerPath.includes('manager')
    ) return 'utility';

    return 'source';
  }

  private extractFileType(path: string, category: 'test' | 'utility' | 'source' | 'config'): string {
    const lowerPath = path.toLowerCase();
    const fileName = path.split('/').pop()?.toLowerCase() || '';

    if (category === 'config') {
      if (fileName === 'pom.xml' || fileName === 'build.gradle' || fileName === 'build.gradle.kts' || fileName === 'package.json') return 'build';
      if (fileName === 'webdriver.properties' || lowerPath.includes('selenium')) return 'selenium-config';
      if (fileName === 'testng.xml' || fileName === 'pytest.ini' || fileName === 'junit.properties') return 'testng';
      if (fileName === '.env' || fileName === '.env.example') return 'env';
      if (fileName.endsWith('.properties')) return 'properties';
      return 'config';
    }

    if (category === 'utility') {
      if (lowerPath.includes('pageobject') || lowerPath.includes('page-object')) return 'page-object';
      if (lowerPath.includes('basepage')) return 'base-class';
      if (lowerPath.includes('driver')) return 'driver-manager';
      if (lowerPath.includes('listener')) return 'listener';
      if (lowerPath.includes('helper')) return 'helper';
      if (lowerPath.includes('util') || lowerPath.includes('utility')) return 'util';
      if (lowerPath.includes('fixture')) return 'fixture';
      if (lowerPath.includes('constant')) return 'constant';
      return 'helper';
    }

    if (category === 'test') return 'test';

    if (lowerPath.includes('controller')) return 'controller';
    if (lowerPath.includes('service')) return 'service';
    if (lowerPath.includes('model') || lowerPath.includes('entity')) return 'model';
    if (lowerPath.includes('manager')) return 'manager';
    return 'main';
  }

  private extractDependencies(fileContent: string): string[] {
    const dependencies: string[] = [];
    const importPatterns = [
      /import\s+(?:{[^}]+}|[\w.]+)\s+from\s+['"]([^'"]+)['"]/g,
      /import\s+['"]([^'"]+)['"]/g,
      /(?:^|\n)\s*import\s+(?:static\s+)?(?:[*\w.[{},\s]+)\s+from\s+[\w.]+/g,
      /(?:^|\n)\s*from\s+[\w.]+\s+import\s+/g,
      /require\(['"]([^'"]+)['"]\)/g,
    ];
    for (const pattern of importPatterns) {
      let match;
      while ((match = pattern.exec(fileContent)) !== null) {
        if (match[1]) dependencies.push(match[1]);
      }
    }
    return [...new Set(dependencies)];
  }

  private extractMetadata(filePath: string, fileContent: string): { size: number; directory: string; fileName: string; extension: string } {
    const pathParts = filePath.split('/');
    const fileName = pathParts[pathParts.length - 1] || '';
    const directory = pathParts.slice(0, -1).join('/') || '/';
    const extension = fileName.includes('.') ? '.' + fileName.split('.').pop() : '';
    const size = fileContent.length;
    return { size, directory, fileName, extension };
  }

  private parseImports(fileContent: string): Array<{ module: string; items: string[] }> {
    const imports: Array<{ module: string; items: string[] }> = [];

    const es6Pattern = /import\s+(?:{([^}]+)}|(\w+))\s+from\s+['"]([^'"]+)['"]/g;
    let match;
    while ((match = es6Pattern.exec(fileContent)) !== null) {
      const items = match[1] ? match[1].split(',').map(s => s.trim()) : (match[2] ? [match[2]] : []);
      imports.push({ module: match[3], items });
    }

    const javaPattern = /import\s+(?:static\s+)?([\w.]+(?:\.\*)?)\s*;/g;
    while ((match = javaPattern.exec(fileContent)) !== null) {
      const moduleName = match[1];
      const items = moduleName.endsWith('.*') ? ['*'] : [moduleName.split('.').pop() || ''];
      const module = moduleName.replace(/\.\*/, '').replace(/\.\w+$/, '');
      imports.push({ module, items });
    }

    const pythonFromPattern = /from\s+([\w.]+)\s+import\s+([^;\n]+)/g;
    while ((match = pythonFromPattern.exec(fileContent)) !== null) {
      const items = match[2].split(',').map(s => s.trim());
      imports.push({ module: match[1], items });
    }

    const pythonPattern = /import\s+([\w.]+)(?:\s+as\s+\w+)?/g;
    while ((match = pythonPattern.exec(fileContent)) !== null) {
      imports.push({ module: match[1], items: [match[1].split('.').pop() || ''] });
    }

    const requirePattern = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    while ((match = requirePattern.exec(fileContent)) !== null) {
      imports.push({ module: match[1], items: ['*'] });
    }

    const uniqueMap = new Map<string, string[]>();
    for (const imp of imports) {
      const existing = uniqueMap.get(imp.module) || [];
      const combined = [...new Set([...existing, ...imp.items])];
      uniqueMap.set(imp.module, combined);
    }

    return Array.from(uniqueMap.entries()).map(([module, items]) => ({ module, items }));
  }

  private async analyzeFileForSelenium(
    fileContent: string,
    filePath: string,
    category: 'source'
  ): Promise<{
    usage: string;
    dependencies: string[];
    conversion?: { required: boolean; reason: string; scope?: string; confidence?: number };
  }> {
    const dependencies = this.extractDependencies(fileContent);
    let usage = '';
    let conversion = undefined;

    if (!this.llmGatewayClient || !fileContent) {
      return { usage: 'Unable to analyze', dependencies };
    }

    try {
      const prompt = getAnalyzeSeleniumSourcePrompt(fileContent, filePath);
      const analysisResult = await this.callToolWithTimeout(
        this.llmGatewayClient,
        'reason',
        { prompt },
        30000
      );
      const analysisContent = (analysisResult.content as { type: string; text: string }[])[0];
      const analysisData = JSON.parse(analysisContent.text);

      usage = analysisData.hasSeleniumUsage ? 'Uses Selenium' : 'No direct Selenium usage';
      conversion = {
        required: analysisData.conversionRequired || false,
        reason: analysisData.conversionReason || 'Unable to determine',
        scope: analysisData.conversionScope,
      };
    } catch (e) {
      usage = 'Unable to analyze';
    }

    return { usage, dependencies, conversion };
  }

  // ─── Dependency Graph Building ──────────────────────────────────────────────

  private buildDependencyGraph(
    testFiles: any[],
    utilityFiles: any[],
    sourceFiles: any[],
    configFiles: any[]
  ): {
    nodes: Array<{ path: string; type: 'test' | 'utility' | 'source' | 'config'; fileType: string }>;
    edges: Array<{ from: string; to: string; type: 'import' | 'require' | 'config-ref'; items?: string[] }>;
  } {
    const nodes: Array<{ path: string; type: 'test' | 'utility' | 'source' | 'config'; fileType: string }> = [];
    const edges: Array<{ from: string; to: string; type: 'import' | 'require' | 'config-ref'; items?: string[] }> = [];
    const fileMap = new Map<string, { type: 'test' | 'utility' | 'source' | 'config'; fileType: string }>();

    testFiles.forEach((f) => { nodes.push({ path: f.path, type: 'test', fileType: 'test' }); fileMap.set(f.path, { type: 'test', fileType: 'test' }); });
    utilityFiles.forEach((f) => { nodes.push({ path: f.path, type: 'utility', fileType: f.type }); fileMap.set(f.path, { type: 'utility', fileType: f.type }); });
    sourceFiles.forEach((f) => { nodes.push({ path: f.path, type: 'source', fileType: f.type }); fileMap.set(f.path, { type: 'source', fileType: f.type }); });
    configFiles.forEach((f) => { nodes.push({ path: f.path, type: 'config', fileType: f.type }); fileMap.set(f.path, { type: 'config', fileType: f.type }); });

    const addEdgesForFile = (file: any) => {
      if (!file.imports || !Array.isArray(file.imports)) return;
      for (const imp of file.imports) {
        const resolvedPath = this.resolveImportPath(imp.module, file.path);
        if (resolvedPath && fileMap.has(resolvedPath)) {
          edges.push({ from: file.path, to: resolvedPath, type: 'import', items: imp.items });
        }
      }
    };

    testFiles.forEach(addEdgesForFile);
    utilityFiles.forEach(addEdgesForFile);
    sourceFiles.forEach(addEdgesForFile);

    return { nodes, edges };
  }

  private resolveImportPath(moduleName: string, fromFilePath: string): string | null {
    if (!moduleName.startsWith('.') && !moduleName.includes('selenium') && !moduleName.includes('webdriver')) {
      return null;
    }
    if (moduleName.startsWith('.')) {
      const fromDir = fromFilePath.substring(0, fromFilePath.lastIndexOf('/'));
      const parts = (fromDir + '/' + moduleName).split('/');
      const normalized: string[] = [];
      for (const part of parts) {
        if (part === '..') normalized.pop();
        else if (part !== '.') normalized.push(part);
      }
      return normalized.join('/');
    }
    return null;
  }

  private detectCircularDependencies(edges: Array<{ from: string; to: string }>): string[][] {
    const cycles: string[][] = [];
    const visited = new Set<string>();
    const recursionStack = new Set<string>();

    const dfs = (node: string, path: string[]): void => {
      visited.add(node);
      recursionStack.add(node);
      path.push(node);
      const neighbors = edges.filter((e) => e.from === node).map((e) => e.to);
      for (const neighbor of neighbors) {
        if (!visited.has(neighbor)) {
          dfs(neighbor, [...path]);
        } else if (recursionStack.has(neighbor)) {
          const cycleStart = path.indexOf(neighbor);
          if (cycleStart !== -1) cycles.push(path.slice(cycleStart).concat([neighbor]));
        }
      }
      recursionStack.delete(node);
    };

    const allNodes = new Set<string>();
    edges.forEach((e) => { allNodes.add(e.from); allNodes.add(e.to); });
    for (const node of allNodes) {
      if (!visited.has(node)) dfs(node, []);
    }
    return cycles;
  }

  private findOrphanedFiles(nodes: Array<{ path: string }>, edges: Array<{ from: string; to: string }>): string[] {
    const nodeSet = new Set(nodes.map((n) => n.path));
    const referencedFiles = new Set<string>();
    edges.forEach((e) => { referencedFiles.add(e.from); referencedFiles.add(e.to); });
    return Array.from(nodeSet).filter((path) => !referencedFiles.has(path));
  }

  private calculateMaxDependencyDepth(edges: Array<{ from: string; to: string }>): number {
    const depthMap = new Map<string, number>();
    const calculateDepth = (node: string): number => {
      if (depthMap.has(node)) return depthMap.get(node)!;
      const dependents = edges.filter((e) => e.from === node).map((e) => e.to);
      if (dependents.length === 0) { depthMap.set(node, 0); return 0; }
      const maxDepth = Math.max(...dependents.map((d) => calculateDepth(d)));
      depthMap.set(node, maxDepth + 1);
      return maxDepth + 1;
    };
    const allNodes = new Set<string>();
    edges.forEach((e) => { allNodes.add(e.from); allNodes.add(e.to); });
    let maxDepth = 0;
    for (const node of allNodes) maxDepth = Math.max(maxDepth, calculateDepth(node));
    return maxDepth;
  }

  // ─── Main Manifest Builder ──────────────────────────────────────────────────

  private async buildMigrationManifest(
    repoUrl: string,
    files: Array<{ path: string; type: string; size?: number }>,
    jobId: string,
    cloneRoot: string
  ): Promise<MigrationManifest> {
    const toFullPath = (relPath: string): string => {
      if (!cloneRoot) return relPath;
      const normalized = resolve(cloneRoot, relPath);
      const rel = relative(cloneRoot, normalized);
      if (rel.startsWith('..') || rel === '..') {
        console.warn(`[scanner] Path traversal blocked: ${relPath} resolved outside clone root`);
        throw new Error(`Path traversal detected: ${relPath}`);
      }
      return normalized;
    };

    // Step 0: Extract all configuration files
    const configFiles = files.filter((f) => f.type === 'file' && this.isConfigFile(f.path));
    console.log(`[scanner] Found ${configFiles.length} configuration files`);

    // Step 1: Filter all code files
    const codeFiles = files.filter((f) => f.type === 'file' && this.isCodeFile(f.path));
    console.log(`[scanner] Found ${codeFiles.length} total code files`);

    // Step 2: Categorize code files
    const categorized = codeFiles.reduce(
      (acc, file) => {
        const category = this.categorizeFile(file.path);
        if (category === 'test') acc.test.push(file);
        else if (category === 'utility') acc.utility.push(file);
        else if (category === 'source') acc.source.push(file);
        return acc;
      },
      { test: [] as any[], utility: [] as any[], source: [] as any[] }
    );

    console.log(`[scanner] Categorized: ${categorized.test.length} test, ${categorized.utility.length} utility, ${categorized.source.length} source files`);

    // Step 3: Process test files — single LLM call per file
    console.log(`[scanner] Processing ${categorized.test.length} test files in parallel...`);
    const testFileResults = await Promise.all(
      categorized.test.map(async (file) => {
        let fileContent = '';
        try {
          if (this.githubMcpClient) {
            const readResult = await this.callToolWithTimeout(this.githubMcpClient, 'read_file', { path: toFullPath(file.path) }, 15000);
            const readContent = (readResult.content as { type: string; text: string }[])[0];
            fileContent = JSON.parse(readContent.text).content ?? '';
          }
        } catch (e) { fileContent = ''; }

        let analysisData: any = {};
        try {
          if (this.llmGatewayClient && fileContent) {
            const intentResult = await this.callToolWithTimeout(
              this.llmGatewayClient, 'reason',
              { prompt: getAnalyzeSeleninumTestPrompt(fileContent) },
              45000
            );
            const intentContent = (intentResult.content as { type: string; text: string }[])[0];
            analysisData = JSON.parse(intentContent.text);
          }
        } catch (e) { analysisData = {}; }

        const metadata = this.extractMetadata(file.path, fileContent);
        console.log(`[scanner] Processed test: ${file.path} (${analysisData.testCount ?? 0} tests, ${fileContent.length} bytes)`);
        return {
          path: file.path,
          framework: analysisData.framework || 'selenium',
          testCount: analysisData.testCount || 0,
          testNames: analysisData.testNames || [],
          intent: analysisData.intent || '',
          content: fileContent,
          annotations: analysisData.annotations || {
            beforeAll: [], afterAll: [], beforeEach: [], afterEach: [],
            testAnnotations: [], groups: [], dataProviders: [],
          },
          locators: analysisData.locators || [],
          actions: analysisData.actions || [],
          assertions: analysisData.assertions || [],
          waits: analysisData.waits || [],
          browserInteractions: analysisData.browserInteractions || [],
          pageObjectsUsed: analysisData.pageObjectsUsed || [],
          testDataSources: analysisData.testDataSources || [],
          imports: analysisData.imports || [],
          baseClass: analysisData.baseClass || null,
          parallelConfig: analysisData.parallelConfig || { enabled: false, threadCount: null, scope: null },
          metadata,
        };
      })
    );

    // Step 4: Process utility files — single LLM call per file
    console.log(`[scanner] Processing ${categorized.utility.length} utility files in parallel...`);
    const utilityFileResults = await Promise.all(
      categorized.utility.map(async (file) => {
        let fileContent = '';
        try {
          if (this.githubMcpClient) {
            const readResult = await this.callToolWithTimeout(this.githubMcpClient, 'read_file', { path: toFullPath(file.path) }, 15000);
            const readContent = (readResult.content as { type: string; text: string }[])[0];
            fileContent = JSON.parse(readContent.text).content ?? '';
          }
        } catch (e) { fileContent = ''; }

        const dependencies = this.extractDependencies(fileContent);
        const fileType = this.extractFileType(file.path, 'utility');
        const metadata = this.extractMetadata(file.path, fileContent);
        const imports = this.parseImports(fileContent);

        // Single LLM call for all rich utility fields
        let rawUtilityAnalysis: any = {};
        try {
          if (this.llmGatewayClient && fileContent) {
            const rawResult = await this.callToolWithTimeout(
              this.llmGatewayClient, 'reason',
              { prompt: getAnalyzeSeleniumUtilityPrompt(fileContent, file.path) },
              45000
            );
            const rawContent = (rawResult.content as { type: string; text: string }[])[0];
            rawUtilityAnalysis = JSON.parse(rawContent.text);
          }
        } catch (e) { rawUtilityAnalysis = {}; }

        console.log(`[scanner] Processed utility: ${file.path} (${fileType}, ${fileContent.length} bytes, ${imports.length} imports, conversion=${rawUtilityAnalysis.conversionRequired})`);
        return {
          path: file.path,
          type: fileType,
          seleniumbUsage: rawUtilityAnalysis.primaryPurpose || 'Selenium utility',
          dependencies,
          content: fileContent,
          imports,
          pageObjectDetails: rawUtilityAnalysis.pageObjectDetails || null,
          driverManagerDetails: rawUtilityAnalysis.driverManagerDetails || null,
          playwrightEquivalent: rawUtilityAnalysis.playwrightEquivalent || '',
          conversion: {
            required: rawUtilityAnalysis.conversionRequired || false,
            reason: rawUtilityAnalysis.conversionReason || 'Unable to determine',
            scope: rawUtilityAnalysis.conversionScope,
          },
          metadata,
        };
      })
    );

    // Step 5: Process source files — single LLM call per file
    console.log(`[scanner] Processing ${categorized.source.length} source files in parallel...`);
    const sourceFileResults = await Promise.all(
      categorized.source.map(async (file) => {
        let fileContent = '';
        try {
          if (this.githubMcpClient) {
            const readResult = await this.callToolWithTimeout(this.githubMcpClient, 'read_file', { path: toFullPath(file.path) }, 15000);
            const readContent = (readResult.content as { type: string; text: string }[])[0];
            fileContent = JSON.parse(readContent.text).content ?? '';
          }
        } catch (e) { fileContent = ''; }

        const { usage, dependencies, conversion } = await this.analyzeFileForSelenium(fileContent, file.path, 'source');
        const fileType = this.extractFileType(file.path, 'source');
        const metadata = this.extractMetadata(file.path, fileContent);
        const imports = this.parseImports(fileContent);

        console.log(`[scanner] Processed source: ${file.path} (${fileType}, ${fileContent.length} bytes, ${imports.length} imports, conversion=${conversion?.required})`);
        return {
          path: file.path,
          type: fileType,
          seleniumbUsage: usage,
          dependencies,
          content: fileContent,
          imports,
          conversion: conversion || { required: false, reason: 'Unable to determine' },
          metadata,
        };
      })
    );

    const totalTests = testFileResults.reduce((sum, f) => sum + f.testCount, 0);

    // Step 6: Process configuration files — single LLM call per file
    console.log(`[scanner] Processing ${configFiles.length} configuration files in parallel...`);
    const configFileResults = await Promise.all(
      configFiles.map(async (file) => {
        let fileContent = '';
        try {
          if (this.githubMcpClient) {
            const readResult = await this.callToolWithTimeout(this.githubMcpClient, 'read_file', { path: toFullPath(file.path) }, 15000);
            const readContent = (readResult.content as { type: string; text: string }[])[0];
            fileContent = JSON.parse(readContent.text).content ?? '';
          }
        } catch (e) { fileContent = ''; }

        const fileType = this.extractFileType(file.path, 'config');
        const metadata = this.extractMetadata(file.path, fileContent);

        // Derive purpose from fileType (no LLM needed for this)
        let purpose = 'Configuration file';
        if (fileType === 'build') purpose = 'Build and dependency management configuration';
        else if (fileType === 'selenium-config') purpose = 'Selenium/WebDriver specific configuration';
        else if (fileType === 'testng') purpose = 'Test framework configuration';
        else if (fileType === 'env') purpose = 'Environment variables and secrets';
        else if (fileType === 'properties') purpose = 'Application properties configuration';

        // Single LLM call for all rich config fields
        let rawConfigAnalysis: any = {};
        try {
          if (this.llmGatewayClient && fileContent) {
            const rawResult = await this.callToolWithTimeout(
              this.llmGatewayClient, 'reason',
              { prompt: getAnalyzeSeleniumConfigPrompt(fileContent, file.path) },
              45000
            );
            const rawContent = (rawResult.content as { type: string; text: string }[])[0];
            rawConfigAnalysis = JSON.parse(rawContent.text);
          }
        } catch (e) { rawConfigAnalysis = {}; }

        console.log(`[scanner] Processed config: ${file.path} (${fileType}, ${fileContent.length} bytes)`);
        return {
          path: file.path,
          type: fileType,
          purpose,
          content: fileContent,
          buildTool: rawConfigAnalysis.buildTool || null,
          testFramework: rawConfigAnalysis.testFramework || 'unknown',
          testFrameworkVersion: rawConfigAnalysis.testFrameworkVersion || null,
          seleniumVersion: rawConfigAnalysis.seleniumVersion || null,
          javaVersion: rawConfigAnalysis.javaVersion || null,
          dependencies: rawConfigAnalysis.dependencies || [],
          suiteConfig: rawConfigAnalysis.suiteConfig || null,
          baseUrl: rawConfigAnalysis.baseUrl || null,
          reportingConfig: rawConfigAnalysis.reportingConfig || null,
          screenshotOnFailure: rawConfigAnalysis.screenshotOnFailure || false,
          environmentVariables: rawConfigAnalysis.environmentVariables || [],
          seleniumPatterns: {
            browserSetupPatterns: rawConfigAnalysis.browserSetupPatterns,
            waitStrategies: rawConfigAnalysis.waitStrategies,
            driverConfiguration: rawConfigAnalysis.driverConfiguration,
            migrationNotes: rawConfigAnalysis.migrationNotes,
          },
          metadata,
        };
      })
    );

    // Step 7: Build dependency graph
    console.log(`[scanner] Building dependency graph...`);
    const fileGraph = this.buildDependencyGraph(testFileResults, utilityFileResults, sourceFileResults, configFileResults);
    const circularDeps = this.detectCircularDependencies(fileGraph.edges);
    const orphanedFiles = this.findOrphanedFiles(fileGraph.nodes, fileGraph.edges);
    const maxDepth = this.calculateMaxDependencyDepth(fileGraph.edges);

    console.log(`[scanner] Dependency graph: ${fileGraph.nodes.length} nodes, ${fileGraph.edges.length} edges, max depth: ${maxDepth}`);
    if (circularDeps.length > 0) console.log(`[scanner] WARNING: ${circularDeps.length} circular dependencies detected`);
    if (orphanedFiles.length > 0) console.log(`[scanner] INFO: ${orphanedFiles.length} orphaned files (no dependencies)`);

    // Extract top-level build/framework info from the primary build config
    const primaryConfig = configFileResults.find(c => c.type === 'build') || configFileResults[0];

    return {
      repoUrl,
      scanDate: new Date().toISOString(),
      testFiles: testFileResults,
      utilityFiles: utilityFileResults,
      sourceFiles: sourceFileResults,
      configFiles: configFileResults,
      fileGraph,
      summary: {
        totalFiles: codeFiles.length + configFiles.length,
        totalTests,
        testFileCount: testFileResults.length,
        utilityFileCount: utilityFileResults.length,
        sourceFileCount: sourceFileResults.length,
        configFileCount: configFileResults.length,
        frameworks: ['selenium'],
        buildTool: primaryConfig?.buildTool || null,
        testFramework: primaryConfig?.testFramework || null,
        baseUrl: primaryConfig?.baseUrl || null,
        reportingConfig: primaryConfig?.reportingConfig || null,
        dependencyStats: {
          totalDependencies: fileGraph.edges.length,
          maxDepth,
          circularDependencies: circularDeps,
          orphanedFiles,
        },
      },
    };
  }

  private async checkRateLimit(jobId: string, operation: string): Promise<void> {
    if (!this.rateLimiterClient) return;
    try {
      await this.rateLimiterClient.callTool({
        name: 'check_limit',
        arguments: { agent: 'selenium-repo-scanner', operation, jobId },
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