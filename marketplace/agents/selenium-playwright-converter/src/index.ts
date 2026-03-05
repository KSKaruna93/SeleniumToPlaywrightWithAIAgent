import dotenv from 'dotenv';
import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
dotenv.config({ path: resolve(__dirname, '../../../../../.env') });

import { Agent, AgentMessage } from '@agentic-marketplace/sdk';
import type { AgentCapability } from '@agentic-marketplace/registry';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import {
  SYSTEM_PROMPT,
  buildConversionPrompt,
  stripMarkdownFences,
  toSpecFilename,
  deriveBaseUrl,
  extractRepoName,
  generateFallbackTemplate,
  generatePlaywrightConfig,
  generatePackageJson,
  generateTsConfig,
  generateGitignore,
  generateEnvExample,
  generateReadme,
  generateBaseFixture,
  generateTestUtils,
} from './playwright-migration-rules.js';

interface ConvertedFile {
  originalPath: string;
  newPath: string;
  content: string;
  conversionNotes: string[];
  isScaffold?: boolean;
}

export class SeleniumPlaywrightConverter extends Agent {
  private llmGatewayClient: Client | null = null;
  private observabilityClient: Client | null = null;

  getCapabilities(): AgentCapability[] {
    return [
      {
        name: 'code-conversion',
        description: 'Convert Selenium tests to Playwright TypeScript',
        inputSchema: {
          type: 'object',
          properties: {
            manifest: { type: 'object', description: 'Migration manifest from repo-scanner' },
            jobId: { type: 'string', description: 'Job identifier' },
          },
          required: ['manifest', 'jobId'],
        },
      },
    ];
  }

  getMCPServers(): string[] {
    return ['llm-gateway', 'observability-logger'];
  }

  getDescription(): string {
    return 'Converts Selenium tests to a complete Playwright TypeScript project';
  }

  async start(): Promise<void> {
    await super.start();
    await this.connectMCP();
  }

  private async connectMCP(): Promise<void> {
    try {
      const p = join(__dirname, '../../../mcp-servers/llm-gateway/dist/index.js');
      this.llmGatewayClient = new Client({ name: 'converter-llm-client', version: '1.0.0' }, { capabilities: {} });
      await this.llmGatewayClient.connect(new StdioClientTransport({ command: 'node', args: [p] }));
      console.log('✓ converter connected to llm-gateway');
    } catch (e) { console.warn('⚠ Could not connect to llm-gateway:', e); }

    try {
      const p = join(__dirname, '../../../mcp-servers/observability-logger/dist/index.js');
      this.observabilityClient = new Client({ name: 'converter-observability-client', version: '1.0.0' }, { capabilities: {} });
      await this.observabilityClient.connect(new StdioClientTransport({ command: 'node', args: [p] }));
      console.log('✓ converter connected to observability-logger');
    } catch (e) { console.warn('⚠ observability-logger not available:', e); }
  }

  async handle(message: AgentMessage): Promise<any> {
    console.log(`[converter] Received task: ${message.task}`);
    if (message.task === 'convert') {
      return await this.convertManifest(message.payload.manifest, message.payload.jobId);
    }
    throw new Error(`Unknown task: ${message.task}`);
  }

  // ─── Step 1: Convert each Selenium file via LLM (parallel) ───────────────────

  private async convertManifest(manifest: any, jobId: string): Promise<any> {
    console.log(`[converter] Starting conversion for job: ${jobId}`);

    if (!manifest || !Array.isArray(manifest.testFiles)) {
      return { success: false, error: 'manifest.testFiles is missing or not an array' };
    }

    await this.logEvent(jobId, 'conversion-started', {});

    const baseUrl = deriveBaseUrl(manifest.repoUrl || '');

    console.log(`[converter] Converting ${manifest.testFiles.length} files in parallel...`);
    const convertedTestFiles: ConvertedFile[] = await Promise.all(
      manifest.testFiles.map((testFile: any) => this.convertSingleFile(testFile, jobId))
    );

    console.log(`[converter] Generating project scaffold...`);
    const scaffoldFiles = this.buildScaffold(manifest, convertedTestFiles, baseUrl);
    
    console.log(`[converter] DEBUG: scaffoldFiles.length = ${scaffoldFiles.length}`);
    console.log(`[converter] DEBUG: scaffoldFiles paths:`, scaffoldFiles.map(f => f.newPath));

    const allFiles = [...convertedTestFiles, ...scaffoldFiles];
    
    console.log(`[converter] DEBUG: allFiles.length = ${allFiles.length}`);
    console.log(`[converter] DEBUG: allFiles:`, allFiles.map(f => ({ newPath: f.newPath, hasContent: !!f.content, isScaffold: f.isScaffold })));

    await this.logEvent(jobId, 'conversion-complete', {
      testFiles: convertedTestFiles.length,
      scaffoldFiles: scaffoldFiles.length,
    });

    const result = {
      success: true,
      data: {
        originalManifest: manifest,
        convertedFiles: allFiles,
        summary: {
          totalFiles: allFiles.length,
          testFiles: convertedTestFiles.length,
          scaffoldFiles: scaffoldFiles.length,
          conversionDate: new Date().toISOString(),
          baseUrl,
        },
      },
    };
    
    console.log(`[converter] DEBUG: returning result with convertedFiles.length =`, result.data.convertedFiles.length);
    return result;
  }

  private async convertSingleFile(testFile: any, jobId: string): Promise<ConvertedFile> {
    console.log(`[converter] Converting: ${testFile.path}`);
    await this.logEvent(jobId, 'file-conversion-started', { file: testFile.path });

    let content = '';

    if (this.llmGatewayClient) {
      try {
        const result = await this.llmGatewayClient.callTool({
          name: 'chat',
          arguments: {
            messages: JSON.stringify([
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user',   content: buildConversionPrompt(testFile) },
            ]),
          },
        });
        const raw = (result.content as { type: string; text: string }[])[0];
        const data = JSON.parse(raw.text);
        content = stripMarkdownFences(data.content || '');
        console.log(`[converter] LLM done: ${testFile.path}`);
      } catch (err: any) {
        console.error(`[converter] LLM failed for ${testFile.path}: ${err.message}`);
      }
    }

    if (!content) content = generateFallbackTemplate(testFile);

    await this.logEvent(jobId, 'file-conversion-complete', { file: testFile.path });

    return {
      originalPath: testFile.path,
      newPath: `tests/${toSpecFilename(testFile.path)}`,
      content,
      conversionNotes: [
        `Converted from: ${testFile.path}`,
        `Framework: ${testFile.framework}`,
        `Intent: ${testFile.intent || 'unknown'}`,
        'Review all // TODO comments before running',
      ],
    };
  }

  // ─── Step 2: Build scaffold (all deterministic — from rules file) ─────────────

  private buildScaffold(
    manifest: any,
    convertedFiles: ConvertedFile[],
    baseUrl: string
  ): ConvertedFile[] {
    try {
      const repoName = extractRepoName(manifest.repoUrl || '');
      const testFileNames = convertedFiles.map(f => f.newPath);
      const conversionDate = new Date().toISOString().split('T')[0];

      const scaffold = (path: string, content: string): ConvertedFile => ({
        originalPath: '', newPath: path, content,
        conversionNotes: ['Auto-generated scaffold file'], isScaffold: true,
      });

      const scaffoldArray: ConvertedFile[] = [];
      
      try {
        console.log(`[converter:buildScaffold] Generating playwright.config.ts...`);
        scaffoldArray.push(scaffold('playwright.config.ts', generatePlaywrightConfig(baseUrl)));
      } catch (e) { console.error(`[converter:buildScaffold] ERROR generating playwright.config.ts:`, e); }
      
      try {
        console.log(`[converter:buildScaffold] Generating package.json...`);
        scaffoldArray.push(scaffold('package.json', generatePackageJson(repoName)));
      } catch (e) { console.error(`[converter:buildScaffold] ERROR generating package.json:`, e); }
      
      try {
        console.log(`[converter:buildScaffold] Generating tsconfig.json...`);
        scaffoldArray.push(scaffold('tsconfig.json', generateTsConfig()));
      } catch (e) { console.error(`[converter:buildScaffold] ERROR generating tsconfig.json:`, e); }
      
      try {
        console.log(`[converter:buildScaffold] Generating .gitignore...`);
        scaffoldArray.push(scaffold('.gitignore', generateGitignore()));
      } catch (e) { console.error(`[converter:buildScaffold] ERROR generating .gitignore:`, e); }
      
      try {
        console.log(`[converter:buildScaffold] Generating .env.example...`);
        scaffoldArray.push(scaffold('.env.example', generateEnvExample(baseUrl)));
      } catch (e) { console.error(`[converter:buildScaffold] ERROR generating .env.example:`, e); }
      
      try {
        console.log(`[converter:buildScaffold] Generating README.md...`);
        scaffoldArray.push(scaffold('README.md', generateReadme(repoName, manifest, testFileNames, conversionDate, baseUrl)));
      } catch (e) { console.error(`[converter:buildScaffold] ERROR generating README.md:`, e); }
      
      try {
        console.log(`[converter:buildScaffold] Generating tests/fixtures/base.ts...`);
        scaffoldArray.push(scaffold('tests/fixtures/base.ts', generateBaseFixture()));
      } catch (e) { console.error(`[converter:buildScaffold] ERROR generating tests/fixtures/base.ts:`, e); }
      
      try {
        console.log(`[converter:buildScaffold] Generating tests/helpers/utils.ts...`);
        scaffoldArray.push(scaffold('tests/helpers/utils.ts', generateTestUtils()));
      } catch (e) { console.error(`[converter:buildScaffold] ERROR generating tests/helpers/utils.ts:`, e); }
      
      console.log(`[converter:buildScaffold] Generated ${scaffoldArray.length} scaffold files successfully`);
      
      return scaffoldArray;
    } catch (error) {
      console.error(`[converter:buildScaffold] CRITICAL ERROR in buildScaffold:`, error);
      return [];
    }
  }

  // ─── Observability ────────────────────────────────────────────────────────────

  private async logEvent(jobId: string, eventType: string, data: any): Promise<void> {
    if (!this.observabilityClient) { console.log(`[observability] ${eventType}:`, data); return; }
    try {
      await this.observabilityClient.callTool({
        name: 'record_event',
        arguments: {
          jobId, eventType,
          agent: 'selenium-playwright-converter',
          timestamp: new Date().toISOString(),
          data: JSON.stringify(data),
        },
      });
    } catch (e) { console.warn('Failed to log event:', e); }
  }
}

export default SeleniumPlaywrightConverter;