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
    intent: string;
    content?: string; // full file content
    metadata?: {
      size: number;
      directory: string;
      fileName: string;
    };
  }>;
  utilityFiles: Array<{
    path: string;
    type: string; // 'page-object' | 'helper' | 'base-class' | 'util' | 'driver-manager' | 'listener'
    seleniumbUsage: string; // brief description of Selenium usage
    dependencies: string[]; // list of imported modules/files
    content: string; // full file content
    imports: Array<{ module: string; items: string[] }>; // parsed imports
    conversion: {
      required: boolean; // does this file need conversion?
      reason: string; // why it needs/doesn't need conversion
      scope?: string; // 'minimal' | 'moderate' | 'significant'
      confidence?: number; // 0-100 confidence for conversion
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
    type: string; // 'main' | 'controller' | 'service' | 'model' etc.
    seleniumbUsage: string; // brief description of Selenium usage
    dependencies: string[]; // list of imported modules/files
    content: string; // full file content
    imports: Array<{ module: string; items: string[] }>; // parsed imports
    conversion: {
      required: boolean; // does this file need conversion?
      reason: string; // why it needs/doesn't need conversion
      scope?: string; // 'minimal' | 'moderate' | 'significant'
      confidence?: number; // 0-100 confidence for conversion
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
    type: string; // 'build' | 'selenium-config' | 'testng' | 'env' | 'properties'
    purpose: string; // what this config file is for
    content?: string; // full file content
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
      from: string; // source file path
      to: string; // target file path (imported/required)
      type: 'import' | 'require' | 'config-ref'; // how the dependency is declared
      items?: string[]; // what is imported from the target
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
        // FIX: Explicitly forward env so GITHUB_TOKEN reaches the MCP subprocess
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

    // Build configuration files
    if (
      fileName === 'pom.xml' ||
      fileName === 'build.gradle' ||
      fileName === 'build.gradle.kts' ||
      fileName === 'package.json' ||
      fileName === 'requirements.txt' ||
      fileName === 'setup.py' ||
      fileName === 'Rakefile' ||
      fileName === 'Gemfile'
    ) {
      return true;
    }

    // Test configuration files
    if (
      fileName === 'testng.xml' ||
      fileName === 'junit.properties' ||
      fileName === 'pytest.ini' ||
      fileName === 'tox.ini' ||
      fileName === 'karma.conf.js' ||
      fileName === 'jest.config.js' ||
      fileName === 'mocha.opts'
    ) {
      return true;
    }

    // Selenium/WebDriver configuration
    if (
      lowerPath.includes('selenium') && (lowerPath.includes('.properties') || lowerPath.includes('.xml') || lowerPath.includes('.conf')) ||
      fileName === '.env' ||
      fileName === '.env.example' ||
      fileName === 'config.properties' ||
      fileName === 'webdriver.properties'
    ) {
      return true;
    }

    return false;
  }

  private categorizeFile(path: string): 'test' | 'utility' | 'source' | 'config' | 'unknown' {
    const lowerPath = path.toLowerCase();

    // Check for config files first
    if (this.isConfigFile(path)) {
      return 'config';
    }

    // Test files: contain test/spec/selenium keywords
    if (lowerPath.includes('test') || lowerPath.includes('spec') || lowerPath.includes('selenium')) {
      if (lowerPath.includes('base') && lowerPath.includes('test')) return 'utility'; // BaseTest -> utility
      return 'test';
    }

    // Utility files: page objects, helpers, utilities, constants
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
    ) {
      return 'utility';
    }

    // Default: source files
    return 'source';
  }

  private extractFileType(path: string, category: 'test' | 'utility' | 'source' | 'config'): string {
    const lowerPath = path.toLowerCase();
    const fileName = path.split('/').pop()?.toLowerCase() || '';

    if (category === 'config') {
      // Build tools
      if (fileName === 'pom.xml' || fileName === 'build.gradle' || fileName === 'build.gradle.kts' || fileName === 'package.json') return 'build';
      // Selenium/WebDriver specific config
      if (fileName === 'webdriver.properties' || lowerPath.includes('selenium')) return 'selenium-config';
      // Test framework config
      if (fileName === 'testng.xml' || fileName === 'pytest.ini' || fileName === 'junit.properties') return 'testng';
      // Environment files
      if (fileName === '.env' || fileName === '.env.example') return 'env';
      // Generic properties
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

    if (category === 'test') {
      return 'test';
    }

    // Source file types
    if (lowerPath.includes('controller')) return 'controller';
    if (lowerPath.includes('service')) return 'service';
    if (lowerPath.includes('model') || lowerPath.includes('entity')) return 'model';
    if (lowerPath.includes('manager')) return 'manager';
    return 'main';
  }

  private extractDependencies(fileContent: string): string[] {
    const dependencies: string[] = [];
    
    // Extract import statements (Java, Python, TypeScript/JavaScript)
    const importPatterns = [
      /import\s+(?:{[^}]+}|[\w.]+)\s+from\s+['"]([^'"]+)['"]/g, // ES6 imports
      /import\s+['"]([^'"]+)['"]/g, // ES6 default imports
      /(?:^|\n)\s*import\s+(?:static\s+)?(?:[*\w.[{},\s]+)\s+from\s+[\w.]+/g, // Java imports
      /(?:^|\n)\s*from\s+[\w.]+\s+import\s+/g, // Python imports
      /require\(['"]([^'"]+)['"]\)/g, // CommonJS requires
    ];

    for (const pattern of importPatterns) {
      let match;
      while ((match = pattern.exec(fileContent)) !== null) {
        if (match[1]) {
          dependencies.push(match[1]);
        }
      }
    }

    return [...new Set(dependencies)]; // Remove duplicates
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

    // ES6 imports: import { x, y } from 'module'
    const es6Pattern = /import\s+(?:{([^}]+)}|(\w+))\s+from\s+['"]([^'"]+)['"]/g;
    let match;
    while ((match = es6Pattern.exec(fileContent)) !== null) {
      const items = match[1] ? match[1].split(',').map(s => s.trim()) : (match[2] ? [match[2]] : []);
      imports.push({ module: match[3], items });
    }

    // Java imports: import package.Class; or import package.*;
    const javaPattern = /import\s+(?:static\s+)?([\w.]+(?:\.\*)?)\s*;/g;
    while ((match = javaPattern.exec(fileContent)) !== null) {
      const moduleName = match[1];
      const items = moduleName.endsWith('.*') ? ['*'] : [moduleName.split('.').pop() || ''];
      const module = moduleName.replace(/\.\*/, '').replace(/\.\w+$/, '');
      imports.push({ module, items });
    }

    // Python imports: from module import x, y or import module
    const pythonFromPattern = /from\s+([\w.]+)\s+import\s+([^;\n]+)/g;
    while ((match = pythonFromPattern.exec(fileContent)) !== null) {
      const items = match[2].split(',').map(s => s.trim());
      imports.push({ module: match[1], items });
    }

    const pythonPattern = /import\s+([\w.]+)(?:\s+as\s+\w+)?/g;
    while ((match = pythonPattern.exec(fileContent)) !== null) {
      imports.push({ module: match[1], items: [match[1].split('.').pop() || ''] });
    }

    // CommonJS requires: const module = require('name')
    const requirePattern = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    while ((match = requirePattern.exec(fileContent)) !== null) {
      imports.push({ module: match[1], items: ['*'] });
    }

    // Remove duplicates using module as key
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
    category: 'test' | 'utility' | 'source' | 'config'
  ): Promise<{
    usage: string;
    dependencies: string[];
    conversion?: { required: boolean; reason: string; scope?: string; confidence?: number };
    patterns?: { browserSetup?: string[]; waitStrategies?: string[]; driverConfig?: string[] };
  }> {
    const dependencies = this.extractDependencies(fileContent);
    let usage = '';
    let conversion = undefined;
    let patterns = undefined;

    if (!this.llmGatewayClient || !fileContent) {
      return { usage: 'Unable to analyze', dependencies };
    }

    try {
      // Create appropriate prompt based on file category
      let prompt = '';

      if (category === 'test') {
        prompt = getAnalyzeSeleninumTestPrompt(fileContent);
      } else if (category === 'utility') {
        prompt = getAnalyzeSeleniumUtilityPrompt(fileContent, filePath);
      } else if (category === 'source') {
        prompt = getAnalyzeSeleniumSourcePrompt(fileContent, filePath);
      } else if (category === 'config') {
        prompt = getAnalyzeSeleniumConfigPrompt(fileContent, filePath);
      }

      const analysisResult = await this.callToolWithTimeout(
        this.llmGatewayClient,
        'reason',
        { prompt },
        30000
      );

      const analysisContent = (analysisResult.content as { type: string; text: string }[])[0];
      const analysisData = JSON.parse(analysisContent.text);

      // Extract usage/intent based on category
      if (category === 'test') {
        usage = analysisData.intent || 'Test file';
      } else if (category === 'utility') {
        usage = analysisData.primaryPurpose || 'Selenium utility';
        conversion = {
          required: analysisData.conversionRequired || false,
          reason: analysisData.conversionReason || 'Unable to determine',
          scope: analysisData.conversionScope,
        };
      } else if (category === 'source') {
        usage = analysisData.hasSeleniumUsage ? 'Uses Selenium' : 'No direct Selenium usage';
        conversion = {
          required: analysisData.conversionRequired || false,
          reason: analysisData.conversionReason || 'Unable to determine',
          scope: analysisData.conversionScope,
        };
      } else if (category === 'config') {
        usage = analysisData.configType || 'Configuration file';
        patterns = {
          browserSetup: analysisData.browserSetupPatterns,
          waitStrategies: analysisData.waitStrategies,
          driverConfig: analysisData.driverConfiguration,
        };
      }
    } catch (e) {
      usage = 'Unable to analyze';
    }

    return { usage, dependencies, conversion, patterns };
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

    // Create path map for quick lookup
    const fileMap = new Map<string, { type: 'test' | 'utility' | 'source' | 'config'; fileType: string }>();

    // Add all files as nodes
    testFiles.forEach((f) => {
      nodes.push({ path: f.path, type: 'test', fileType: 'test' });
      fileMap.set(f.path, { type: 'test', fileType: 'test' });
    });

    utilityFiles.forEach((f) => {
      nodes.push({ path: f.path, type: 'utility', fileType: f.type });
      fileMap.set(f.path, { type: 'utility', fileType: f.type });
    });

    sourceFiles.forEach((f) => {
      nodes.push({ path: f.path, type: 'source', fileType: f.type });
      fileMap.set(f.path, { type: 'source', fileType: f.type });
    });

    configFiles.forEach((f) => {
      nodes.push({ path: f.path, type: 'config', fileType: f.type });
      fileMap.set(f.path, { type: 'config', fileType: f.type });
    });

    // Build edges from imports
    const addEdgesForFile = (file: any, fromType: 'test' | 'utility' | 'source') => {
      if (!file.imports || !Array.isArray(file.imports)) return;

      for (const imp of file.imports) {
        // Try to resolve the import to a file in the scanned repo
        const resolvedPath = this.resolveImportPath(imp.module, file.path);
        if (resolvedPath && fileMap.has(resolvedPath)) {
          edges.push({
            from: file.path,
            to: resolvedPath,
            type: 'import',
            items: imp.items,
          });
        }
      }
    };

    testFiles.forEach((f) => addEdgesForFile(f, 'test'));
    utilityFiles.forEach((f) => addEdgesForFile(f, 'utility'));
    sourceFiles.forEach((f) => addEdgesForFile(f, 'source'));

    return { nodes, edges };
  }

  private resolveImportPath(moduleName: string, fromFilePath: string): string | null {
    // Remove node_modules, external packages, standard library references
    if (
      moduleName.startsWith('.') === false &&
      !moduleName.includes('selenium') &&
      !moduleName.includes('webdriver')
    ) {
      return null; // External package
    }

    // Handle relative imports
    if (moduleName.startsWith('.')) {
      const fromDir = fromFilePath.substring(0, fromFilePath.lastIndexOf('/'));
      let resolvedPath = fromDir + '/' + moduleName;

      // Normalize path
      const parts = resolvedPath.split('/');
      const normalized = [];
      for (const part of parts) {
        if (part === '..') {
          normalized.pop();
        } else if (part !== '.') {
          normalized.push(part);
        }
      }
      return normalized.join('/');
    }

    return null;
  }

  private detectCircularDependencies(
    edges: Array<{ from: string; to: string }>
  ): string[][] {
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
          if (cycleStart !== -1) {
            cycles.push(path.slice(cycleStart).concat([neighbor]));
          }
        }
      }

      recursionStack.delete(node);
    };

    const allNodes = new Set<string>();
    edges.forEach((e) => {
      allNodes.add(e.from);
      allNodes.add(e.to);
    });

    for (const node of allNodes) {
      if (!visited.has(node)) {
        dfs(node, []);
      }
    }

    return cycles;
  }

  private findOrphanedFiles(nodes: Array<{ path: string }>, edges: Array<{ from: string; to: string }>): string[] {
    const nodeSet = new Set(nodes.map((n) => n.path));
    const referencedFiles = new Set<string>();

    edges.forEach((e) => {
      referencedFiles.add(e.from);
      referencedFiles.add(e.to);
    });

    return Array.from(nodeSet).filter((path) => !referencedFiles.has(path));
  }

  private calculateMaxDependencyDepth(edges: Array<{ from: string; to: string }>): number {
    const depthMap = new Map<string, number>();

    const calculateDepth = (node: string): number => {
      if (depthMap.has(node)) {
        return depthMap.get(node)!;
      }

      const dependents = edges.filter((e) => e.from === node).map((e) => e.to);
      if (dependents.length === 0) {
        depthMap.set(node, 0);
        return 0;
      }

      const maxDepth = Math.max(...dependents.map((d) => calculateDepth(d)));
      depthMap.set(node, maxDepth + 1);
      return maxDepth + 1;
    };

    const allNodes = new Set<string>();
    edges.forEach((e) => {
      allNodes.add(e.from);
      allNodes.add(e.to);
    });

    let maxDepth = 0;
    for (const node of allNodes) {
      maxDepth = Math.max(maxDepth, calculateDepth(node));
    }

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
    const categorized = codeFiles.reduce((acc, file) => {
      const category = this.categorizeFile(file.path);
      if (category === 'test') acc.test.push(file);
      else if (category === 'utility') acc.utility.push(file);
      else if (category === 'source') acc.source.push(file);
      return acc;
    }, { test: [] as any[], utility: [] as any[], source: [] as any[] });

    console.log(`[scanner] Categorized: ${categorized.test.length} test files, ${categorized.utility.length} utility files, ${categorized.source.length} source files`);

    // Step 3: Process test files (with LLM analysis)
    console.log(`[scanner] Processing ${categorized.test.length} test files in parallel...`);
    const testFileResults = await Promise.all(
      categorized.test.map(async (file) => {
        let fileContent = '';
        try {
          if (this.githubMcpClient) {
            const readResult = await this.callToolWithTimeout(
              this.githubMcpClient,
              'read_file',
              { path: toFullPath(file.path) },
              15000
            );
            const readContent = (readResult.content as { type: string; text: string }[])[0];
            const fileData = JSON.parse(readContent.text);
            fileContent = fileData.content ?? '';
          }
        } catch (e) {
          fileContent = '';
        }

        let testCount = 0;
        let intent = '';
        try {
          if (this.llmGatewayClient && fileContent) {
            const intentResult = await this.callToolWithTimeout(
              this.llmGatewayClient,
              'reason',
              { prompt: getAnalyzeSeleninumTestPrompt(fileContent) },
              30000
            );
            const intentContent = (intentResult.content as { type: string; text: string }[])[0];
            const intentData = JSON.parse(intentContent.text);
            testCount = intentData.testCount || 0;
            intent = intentData.intent || '';
          }
        } catch (e) {
          testCount = 0;
          intent = '';
        }

        const metadata = this.extractMetadata(file.path, fileContent);
        console.log(`[scanner] Processed test: ${file.path} (${testCount} tests, ${fileContent.length} bytes)`);
        return { path: file.path, framework: 'selenium', testCount, intent, content: fileContent, metadata };
      })
    );

    // Step 4: Process utility files (with Selenium analysis)
    console.log(`[scanner] Processing ${categorized.utility.length} utility files in parallel...`);
    const utilityFileResults = await Promise.all(
      categorized.utility.map(async (file) => {
        let fileContent = '';
        try {
          if (this.githubMcpClient) {
            const readResult = await this.callToolWithTimeout(
              this.githubMcpClient,
              'read_file',
              { path: toFullPath(file.path) },
              15000
            );
            const readContent = (readResult.content as { type: string; text: string }[])[0];
            const fileData = JSON.parse(readContent.text);
            fileContent = fileData.content ?? '';
          }
        } catch (e) {
          fileContent = '';
        }

        const { usage, dependencies, conversion, patterns } = await this.analyzeFileForSelenium(
          fileContent,
          file.path,
          'utility'
        );
        const fileType = this.extractFileType(file.path, 'utility');
        const metadata = this.extractMetadata(file.path, fileContent);
        const imports = this.parseImports(fileContent);

        console.log(
          `[scanner] Processed utility: ${file.path} (${fileType}, ${fileContent.length} bytes, ${imports.length} imports, conversion=${conversion?.required})`
        );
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

    // Step 5: Process source files (with Selenium analysis)
    console.log(`[scanner] Processing ${categorized.source.length} source files in parallel...`);
    const sourceFileResults = await Promise.all(
      categorized.source.map(async (file) => {
        let fileContent = '';
        try {
          if (this.githubMcpClient) {
            const readResult = await this.callToolWithTimeout(
              this.githubMcpClient,
              'read_file',
              { path: toFullPath(file.path) },
              15000
            );
            const readContent = (readResult.content as { type: string; text: string }[])[0];
            const fileData = JSON.parse(readContent.text);
            fileContent = fileData.content ?? '';
          }
        } catch (e) {
          fileContent = '';
        }

        const { usage, dependencies, conversion, patterns } = await this.analyzeFileForSelenium(
          fileContent,
          file.path,
          'source'
        );
        const fileType = this.extractFileType(file.path, 'source');
        const metadata = this.extractMetadata(file.path, fileContent);
        const imports = this.parseImports(fileContent);

        console.log(
          `[scanner] Processed source: ${file.path} (${fileType}, ${fileContent.length} bytes, ${imports.length} imports, conversion=${conversion?.required})`
        );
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

    // Step 6: Process configuration files (read and extract metadata)
    console.log(`[scanner] Processing ${configFiles.length} configuration files in parallel...`);
    const configFileResults = await Promise.all(
      configFiles.map(async (file) => {
        let fileContent = '';
        try {
          if (this.githubMcpClient) {
            const readResult = await this.callToolWithTimeout(
              this.githubMcpClient,
              'read_file',
              { path: toFullPath(file.path) },
              15000
            );
            const readContent = (readResult.content as { type: string; text: string }[])[0];
            const fileData = JSON.parse(readContent.text);
            fileContent = fileData.content ?? '';
          }
        } catch (e) {
          fileContent = '';
        }

        const fileType = this.extractFileType(file.path, 'config');
        const fileName = file.path.split('/').pop() || '';
        const metadata = this.extractMetadata(file.path, fileContent);
        let purpose = '';
        let seleniumPatterns = undefined;

        if (fileType === 'build') {
          purpose = 'Build and dependency management configuration';
        } else if (fileType === 'selenium-config') {
          purpose = 'Selenium/WebDriver specific configuration';
          // Analyze selenium config files for patterns
          const { patterns } = await this.analyzeFileForSelenium(fileContent, file.path, 'config');
          seleniumPatterns = patterns ? {
            browserSetupPatterns: patterns.browserSetup,
            waitStrategies: patterns.waitStrategies,
            driverConfiguration: patterns.driverConfig,
          } : undefined;
        } else if (fileType === 'testng') {
          purpose = 'Test framework configuration';
        } else if (fileType === 'env') {
          purpose = 'Environment variables and secrets';
        } else if (fileType === 'properties') {
          purpose = 'Application properties configuration';
        } else {
          purpose = 'Configuration file';
        }

        console.log(`[scanner] Processed config: ${file.path} (${fileType}, ${fileContent.length} bytes)`);
        return { path: file.path, type: fileType, purpose, content: fileContent, seleniumPatterns, metadata };
      })
    );

    // Step 7: Build dependency graph and analyze it
    console.log(`[scanner] Building dependency graph...`);
    const fileGraph = this.buildDependencyGraph(testFileResults, utilityFileResults, sourceFileResults, configFileResults);
    const circularDeps = this.detectCircularDependencies(fileGraph.edges);
    const orphanedFiles = this.findOrphanedFiles(fileGraph.nodes, fileGraph.edges);
    const maxDepth = this.calculateMaxDependencyDepth(fileGraph.edges);

    console.log(
      `[scanner] Dependency graph: ${fileGraph.nodes.length} nodes, ${fileGraph.edges.length} edges, max depth: ${maxDepth}`
    );
    if (circularDeps.length > 0) {
      console.log(`[scanner] WARNING: ${circularDeps.length} circular dependencies detected`);
    }
    if (orphanedFiles.length > 0) {
      console.log(`[scanner] INFO: ${orphanedFiles.length} orphaned files (no dependencies)`);
    }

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