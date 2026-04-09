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
  buildUtilityConversionPrompt,
  buildSourceConversionPrompt,
  buildConfigConversionPrompt,
  buildTestDataConversionPrompt,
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
  generateBaseFixtureFromContent,
  generateTestUtils,
  generateNewPackageJson,
  generateNewPomXml,
  generateNewRequirementsTxt,
  generateNewBuildGradle,
  generateNewDotEnv,
  buildImportPathMap,
  updateImportStatements,
  getConversionOrder,
  groupFilesByConversionOrder,
} from './playwright-migration-rules.js';

interface ConvertedFile {
  originalPath: string;
  newPath: string;
  content: string;
  fileType: 'test' | 'utility' | 'source' | 'config';
  originalFileType?: string;
  conversionNotes: string[];
  isScaffold?: boolean;
  dependencies?: Array<{
    file: string;
    type: 'import' | 'require' | 'config-ref';
    items?: string[];
  }>;
  dependents?: string[];
  conversionMetrics?: {
    originalLineCount?: number;
    convertedLineCount?: number;
    apiTransformations?: number;
    importsUpdated?: number;
  };
}

// How long to wait for a single LLM call — local models are slow on large files.
// Override with LLM_TIMEOUT_MS env var (default 5 minutes).
const LLM_TIMEOUT_MS = parseInt(process.env.LLM_TIMEOUT_MS || '1000000', 10);

// ─── Timer utility for instrumentation ─────────────────────────────────────

class Timer {
  private startTime: number;
  private marks: Map<string, number> = new Map();

  constructor(private label: string) {
    this.startTime = Date.now();
    this.marks.set('start', this.startTime);
  }

  mark(name: string): void {
    this.marks.set(name, Date.now());
  }

  elapsed(mark?: string): number {
    const time = mark ? this.marks.get(mark) || Date.now() : Date.now();
    return time - this.startTime;
  }

  elapsedSince(mark: string): number {
    const markTime = this.marks.get(mark);
    if (!markTime) return 0;
    return Date.now() - markTime;
  }

  getStats(): Record<string, number> {
    const stats: Record<string, number> = {};
    const sortedMarks = Array.from(this.marks.entries()).sort((a, b) => a[1] - b[1]);

    for (let i = 0; i < sortedMarks.length - 1; i++) {
      const [name, time] = sortedMarks[i];
      const [nextName, nextTime] = sortedMarks[i + 1];
      stats[`${name}-to-${nextName}`] = nextTime - time;
    }
    stats.total = Date.now() - this.startTime;
    return stats;
  }

  logStats(): void {
    const stats = this.getStats();
    const lines = [`[timer] ${this.label}:`];
    for (const [key, value] of Object.entries(stats)) {
      lines.push(`  - ${key}: ${value}ms`);
    }
    console.log(lines.join('\n'));
  }

  summary(): string {
    const stats = this.getStats();
    return `${this.label}: total=${stats.total}ms, [${Object.entries(stats)
      .slice(0, -1)
      .map(([k, v]) => `${k}=${v}ms`)
      .join(', ')}]`;
  }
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
            jobId:    { type: 'string', description: 'Job identifier' },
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

  /** Call the LLM gateway with a long timeout and one automatic retry on failure. */
  private async callLLM(messages: Array<{ role: string; content: string }>): Promise<string> {
    if (!this.llmGatewayClient) return '';

    const timer = new Timer('LLM call');
    const msgSize = JSON.stringify(messages).length;

    const attempt = async (attemptNum: number): Promise<string> => {
      const attemptTimer = new Timer(`LLM attempt ${attemptNum}`);
      
      try {
        attemptTimer.mark('before-callTool');
        const result = await this.llmGatewayClient!.callTool(
          { name: 'chat', arguments: { messages: JSON.stringify(messages) } },
          undefined,
          { timeout: LLM_TIMEOUT_MS }
        );
        attemptTimer.mark('after-callTool');
        const networkMs = attemptTimer.elapsedSince('before-callTool');

        attemptTimer.mark('before-parse');
        const raw = (result.content as { type: string; text: string }[])[0];
        const data = JSON.parse(raw.text);
        attemptTimer.mark('after-parse');
        const parseMs = attemptTimer.elapsedSince('before-parse');

        const content = data.content || '';
        const totalMs = attemptTimer.elapsed();

        console.log(
          `[converter] LLM attempt ${attemptNum} succeeded (${totalMs}ms total: ` +
          `network=${networkMs}ms, parse=${parseMs}ms, msg=${msgSize}b, response=${content.length}b)`
        );

        return content;
      } catch (err: any) {
        const totalMs = attemptTimer.elapsed();
        console.warn(
          `[converter] LLM attempt ${attemptNum} failed after ${totalMs}ms (${err?.message})`
        );
        throw err;
      }
    };

    try {
      return await attempt(1);
    } catch (err: any) {
      console.warn(`[converter] Attempt 1 failed, waiting 2s before retry...`);
      await new Promise(r => setTimeout(r, 2000));
      try {
        return await attempt(2);
      } catch (err2: any) {
        const totalMs = timer.elapsed();
        console.error(
          `[converter] Both LLM attempts failed after ${totalMs}ms total. ` +
          `Last error: ${err2?.message}`
        );
        throw err2;
      }
    }
  }

  async handle(message: AgentMessage): Promise<any> {
    console.log(`[converter] Received task: ${message.task}`);

    let result: any;

    if (message.task === 'convert') {
      result = await this.convertManifest(message.payload.manifest, message.payload.jobId);
    } else {
      throw new Error(`Unknown task: ${message.task}`);
    }

    // Publish result to replyTo subject when called via orchestrator busRequest()
    const replyTo: string | undefined = (message as any).replyTo;
    if (replyTo) {
      try {
        await (this as any).bus.publish(replyTo, result);
        console.log(`[converter] Published result to ${replyTo}`);
      } catch (err: any) {
        console.warn(`[converter] Failed to publish to replyTo ${replyTo}:`, err?.message);
      }
    }

    return result;
  }

  // ─── Dependency Helper Methods ─────────────────────────────────────────────

  private getDependenciesForFile(
    filePath: string,
    fileGraph: { nodes: Array<any>; edges: Array<any> }
  ): Array<{ file: string; type: 'import' | 'require' | 'config-ref'; items?: string[] }> {
    return fileGraph.edges
      .filter((edge: any) => edge.from === filePath)
      .map((edge: any) => ({
        file:  edge.to,
        type:  (edge.type || 'import') as 'import' | 'require' | 'config-ref',
        items: edge.items,
      }));
  }

  private getDependentsForFile(
    filePath: string,
    fileGraph: { nodes: Array<any>; edges: Array<any> }
  ): string[] {
    return fileGraph.edges
      .filter((edge: any) => edge.to === filePath)
      .map((edge: any) => edge.from);
  }

  // ─── FIX 2: Shared POM and BaseTest detection ──────────────────────────────

  private computeSharedPageObjects(manifest: any): Set<string> {
    const usage = new Map<string, number>();
    for (const testFile of manifest.testFiles || []) {
      for (const className of testFile.pageObjectsUsed || []) {
        usage.set(className, (usage.get(className) || 0) + 1);
      }
    }
    // A POM used by 2+ test files is "shared" — gets its own file in tests/pages/
    return new Set([...usage.entries()].filter(([, n]) => n > 1).map(([k]) => k));
  }

  private detectBaseTestClasses(manifest: any): Set<string> {
    const baseClasses = new Set<string>();
    for (const f of manifest.utilityFiles || []) {
      if (f.type === 'base-class' || /base.?test|test.?base/i.test(f.path)) {
        const className = f.path.split('/').pop()?.replace(/\.[^.]+$/, '') || '';
        if (className) baseClasses.add(className);
      }
    }
    return baseClasses;
  }

  // ─── Main Conversion ───────────────────────────────────────────────────────

  private async convertManifest(manifest: any, jobId: string): Promise<any> {
    console.log(`[converter] Starting conversion for job: ${jobId}`);

    if (!manifest || !Array.isArray(manifest.testFiles)) {
      return { success: false, error: 'manifest.testFiles is missing or not an array' };
    }

    this.logEvent(jobId, 'conversion-started', {});

    // Filter out files that should never be converted
    const shouldSkip = (path: string): boolean => {
      const name = path.split('/').pop()?.toLowerCase() || '';
      return (
        /jquery|lodash|bootstrap|angular|react|vue|moment|axios|underscore/i.test(name) ||
        name.endsWith('.min.js') ||
        name.endsWith('.min.css') ||
        /surefire-reports?/i.test(path) ||
        /testng-results?\.xml/i.test(name) ||
        /^target\//i.test(path) ||
        name.endsWith('.class') ||
        name.endsWith('.jar')
      );
    };

    manifest.testFiles    = manifest.testFiles.filter((f: any) => !shouldSkip(f.path));
    manifest.utilityFiles = (manifest.utilityFiles || []).filter((f: any) => !shouldSkip(f.path));
    manifest.sourceFiles  = (manifest.sourceFiles  || []).filter((f: any) => !shouldSkip(f.path));
    manifest.configFiles  = (manifest.configFiles  || []).filter((f: any) => !shouldSkip(f.path));

    console.log(
      `[converter] After filtering: ${manifest.testFiles.length} tests, ` +
      `${manifest.utilityFiles.length} utilities, ${manifest.sourceFiles.length} sources, ` +
      `${manifest.configFiles.length} configs`
    );

    // FIX 1: Resolve baseUrl from manifest (not hardcoded)
    const baseUrl = deriveBaseUrl(manifest);
    console.log(`[converter] Resolved baseUrl: ${baseUrl}`);

    // Build maps for dependency resolution
    const filesByPath: Record<string, any> = {};
    for (const file of manifest.utilityFiles || []) filesByPath[file.path] = { ...file, type: 'utility' };
    for (const file of manifest.sourceFiles  || []) filesByPath[file.path] = { ...file, type: 'source' };
    for (const file of manifest.testFiles    || []) filesByPath[file.path] = { ...file, type: 'test' };
    for (const file of manifest.configFiles  || []) filesByPath[file.path] = { ...file, type: 'config' };

    const fileGraph       = manifest.fileGraph || { nodes: [], edges: [] };
    const conversionGroups = groupFilesByConversionOrder(filesByPath, fileGraph);

    // FIX 2: Compute shared POMs and BaseTest classes before conversion loops
    const sharedPageObjects = this.computeSharedPageObjects(manifest);
    const baseTestClasses   = this.detectBaseTestClasses(manifest);
    console.log(`[converter] Shared POMs: ${[...sharedPageObjects].join(', ') || 'none'}`);
    console.log(`[converter] BaseTest classes: ${[...baseTestClasses].join(', ') || 'none'}`);

    // ── Step 1a: Utilities — sequential (dependency order matters) ────────────
    console.log(`[converter] Converting ${conversionGroups.utilities.length} utility files (sequential)...`);
    const convertedUtilityFiles: ConvertedFile[] = [];
    for (const utilityFile of conversionGroups.utilities) {
      convertedUtilityFiles.push(await this.convertUtilityFile(utilityFile, jobId, fileGraph));
    }

    // FIX 3: Convert TestData / Constants files separately with dedicated prompt
    const testDataFiles = (manifest.utilityFiles || []).filter((f: any) =>
      /testdata|test.?data|constants|testconstants/i.test(f.path)
    );
    for (const dataFile of testDataFiles) {
      const outputPath = /constant/i.test(dataFile.path)
        ? 'tests/utils/constants.ts'
        : 'tests/data/testData.ts';

      let content = '';
      if (this.llmGatewayClient && dataFile.content) {
        try {
          const raw = await this.callLLM([
            { role: 'system', content: SYSTEM_PROMPT },
            {
              role: 'user',
              content: buildTestDataConversionPrompt({
                path:       dataFile.path,
                content:    dataFile.content,
                outputPath,
              }),
            },
          ]);
          content = stripMarkdownFences(raw);
          console.log(`[converter] TestData LLM done: ${dataFile.path}`);
        } catch (e: any) {
          console.error(`[converter] TestData LLM failed for ${dataFile.path}: ${e.message}`);
        }
      }
      if (!content) {
        content = `// TODO: convert from ${dataFile.path}\nexport const TestData = {};\n`;
      }

      convertedUtilityFiles.push({
        originalPath:     dataFile.path,
        newPath:          outputPath,
        fileType:         'utility',
        originalFileType: 'test-data',
        content,
        conversionNotes:  [`Converted from test data class: ${dataFile.path}`],
        isScaffold:       false,
      });
    }

    // ── Step 1b: Sources — sequential (dependency order matters) ──────────────
    console.log(`[converter] Converting ${conversionGroups.sources.length} source files (sequential)...`);
    const convertedSourceFiles: ConvertedFile[] = [];
    for (const sourceFile of conversionGroups.sources) {
      convertedSourceFiles.push(await this.convertSourceFile(sourceFile, jobId, fileGraph));
    }

    // ── Step 1c: Tests — parallel (no intra-test dependencies) ────────────────
    console.log(`[converter] Converting ${conversionGroups.tests.length} test files (parallel)...`);
    const convertedTestFiles: ConvertedFile[] = await Promise.all(
      conversionGroups.tests.map((f: any) =>
        // FIX 2: Pass sharedPageObjects, baseTestClasses, and baseUrl
        this.convertTestFile(f, jobId, fileGraph, sharedPageObjects, baseTestClasses, baseUrl)
      )
    );

    // ── Step 1d: Configs — parallel ───────────────────────────────────────────
    console.log(`[converter] Converting ${conversionGroups.configs.length} config files (parallel)...`);
    const convertedConfigFiles: ConvertedFile[] = conversionGroups.configs.length > 0
      ? await Promise.all(
          conversionGroups.configs.map((f: any) => this.convertConfigFile(f, jobId, fileGraph))
        )
      : [];

    // ── Step 2: Rewrite all import paths ──────────────────────────────────────
    console.log(`[converter] Building import path map and updating imports...`);
    const allConvertedFiles = [
      ...convertedUtilityFiles,
      ...convertedSourceFiles,
      ...convertedTestFiles,
      ...convertedConfigFiles,
    ];
    const importPathMap = buildImportPathMap(allConvertedFiles);
    for (const file of allConvertedFiles) {
      if (file.content && !file.isScaffold) {
        // FIX 6: updateImportStatements now preserves full relative paths
        file.content = updateImportStatements(file.content, importPathMap, file.newPath);
        file.conversionNotes.push('Updated import paths for migrated files');
      }
    }

    // ── Step 3: Generate scaffold ─────────────────────────────────────────────
    console.log(`[converter] Generating project scaffold...`);
    // FIX 7: Pass manifest so scaffold can read suiteConfig for playwright.config.ts
    const scaffoldFiles = this.buildScaffold(manifest, convertedTestFiles, baseUrl);

    const allFiles = [...allConvertedFiles, ...scaffoldFiles];

    console.log(
      `[converter] Conversion complete: ${convertedTestFiles.length} tests, ` +
      `${convertedUtilityFiles.length} utilities, ${convertedSourceFiles.length} sources, ` +
      `${convertedConfigFiles.length} configs, ${scaffoldFiles.length} scaffold files`
    );

    this.logEvent(jobId, 'conversion-complete', {
      testFiles:     convertedTestFiles.length,
      utilityFiles:  convertedUtilityFiles.length,
      sourceFiles:   convertedSourceFiles.length,
      configFiles:   convertedConfigFiles.length,
      scaffoldFiles: scaffoldFiles.length,
    });

    return {
      success: true,
      data: {
        originalManifest: manifest,
        convertedFiles:   allFiles,
        summary: {
          totalFiles:     allFiles.length,
          testFiles:      convertedTestFiles.length,
          utilityFiles:   convertedUtilityFiles.length,
          sourceFiles:    convertedSourceFiles.length,
          configFiles:    convertedConfigFiles.length,
          scaffoldFiles:  scaffoldFiles.length,
          conversionDate: new Date().toISOString(),
          baseUrl,
          dependencyAnalysis: {
            conversionOrder:      getConversionOrder(fileGraph, filesByPath),
            importPathMapSize:    Object.keys(importPathMap).length,
            circularDependencies: manifest.summary?.dependencyStats?.circularDependencies || [],
            orphanedFiles:        manifest.summary?.dependencyStats?.orphanedFiles || [],
          },
        },
      },
    };
  }

  // ─── Per-file converters ───────────────────────────────────────────────────

  // FIX 2: Added sharedPageObjects, baseTestClasses, baseUrl params
  private async convertTestFile(
    testFile: any,
    jobId: string,
    fileGraph?: any,
    sharedPageObjects?: Set<string>,
    baseTestClasses?: Set<string>,
    baseUrl?: string,
  ): Promise<ConvertedFile> {
    const timer = new Timer(`convertTestFile: ${testFile.path}`);
    console.log(`[converter] Converting test: ${testFile.path}`);
    this.logEvent(jobId, 'file-conversion-started', { file: testFile.path, type: 'test' });

    let content = '';

    if (this.llmGatewayClient) {
      try {
        timer.mark('compute-metadata');
        // FIX 2: Compute extendsBaseTest and sharedPOMs from scanner data
        const extendsBaseTest = !!(
          testFile.baseClass &&
          baseTestClasses &&
          baseTestClasses.has(testFile.baseClass)
        );

        const sharedPOMs = (testFile.pageObjectsUsed || []).filter(
          (p: string) => sharedPageObjects?.has(p)
        );

        timer.mark('build-prompt');
        // FIX 2 + Rich data: Pass all scanner-extracted fields into prompt
        const promptContent = buildConversionPrompt({
          path:             testFile.path,
          // Detect framework from annotations if not set
          framework: testFile.framework ||
            (testFile.annotations?.testAnnotations?.some((a: string) => a.includes('@Test'))
              ? 'TestNG' : 'unknown'),
          intent:            testFile.intent,
          content:           testFile.content,
          baseUrl,
          extendsBaseTest,
          sharedPageObjects: sharedPOMs,
          // Rich scanner fields
          testNames:           testFile.testNames,
          annotations:         testFile.annotations,
          locators:            testFile.locators,
          actions:             testFile.actions,
          assertions:          testFile.assertions,
          waits:               testFile.waits,
          browserInteractions: testFile.browserInteractions,
          testDataSources:     testFile.testDataSources,
          parallelConfig:      testFile.parallelConfig,
          dataProviders:       testFile.annotations?.dataProviders,
        });

        timer.mark('before-llm');
        const raw = await this.callLLM([
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: promptContent },
        ]);
        timer.mark('after-llm');

        timer.mark('postprocess');
        content = stripMarkdownFences(raw);
        timer.mark('complete');

        console.log(`[converter] Test conversion success: ${timer.summary()}`);
      } catch (err: any) {
        console.error(`[converter] LLM failed for ${testFile.path}: ${err.message}`);
      }
    }

    if (!content) content = generateFallbackTemplate(testFile);

    this.logEvent(jobId, 'file-conversion-complete', { file: testFile.path, type: 'test' });

    const dependencies = fileGraph ? this.getDependenciesForFile(testFile.path, fileGraph) : [];
    const dependents   = fileGraph ? this.getDependentsForFile(testFile.path, fileGraph)   : [];

    return {
      originalPath:     testFile.path,
      newPath:          `tests/${toSpecFilename(testFile.path)}`,
      fileType:         'test',
      originalFileType: testFile.framework,
      content,
      conversionNotes: [
        `Converted from test: ${testFile.path}`,
        `Framework: ${testFile.framework}`,
        `Intent: ${testFile.intent || 'unknown'}`,
        `Test count: ${testFile.testCount || 'unknown'}`,
        `Dependencies count: ${dependencies.length}`,
        'Review all // TODO comments before running',
      ],
      dependencies,
      dependents,
      conversionMetrics: {
        originalLineCount:  testFile.content?.split('\n').length || 0,
        convertedLineCount: content.split('\n').length,
      },
    };
  }

  private async convertUtilityFile(
    utilityFile: any,
    jobId: string,
    fileGraph?: any
  ): Promise<ConvertedFile> {
    const timer = new Timer(`convertUtilityFile: ${utilityFile.path}`);
    console.log(`[converter] Converting utility: ${utilityFile.path}`);
    this.logEvent(jobId, 'file-conversion-started', { file: utilityFile.path, type: 'utility' });

    let content = '';

    if (this.llmGatewayClient) {
      try {
        timer.mark('build-prompt');
        const promptContent = buildUtilityConversionPrompt({
          path:    utilityFile.path,
          type:    utilityFile.type,
          content: utilityFile.content || '',
          // Pass rich scanner fields for better conversion
          pageObjectDetails:    utilityFile.pageObjectDetails,
          driverManagerDetails: utilityFile.driverManagerDetails,
          playwrightEquivalent: utilityFile.playwrightEquivalent,
        });

        timer.mark('before-llm');
        const raw = await this.callLLM([
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: promptContent },
        ]);
        timer.mark('after-llm');

        timer.mark('postprocess');
        content = stripMarkdownFences(raw);
        timer.mark('complete');

        console.log(`[converter] Utility conversion success: ${timer.summary()}`);
      } catch (err: any) {
        console.error(`[converter] LLM failed for ${utilityFile.path}: ${err.message}`);
      }
    }

    if (!content) {
      content =
        `// Converted utility from: ${utilityFile.path}\n` +
        `// Type: ${utilityFile.type}\n` +
        `// TODO: Review and complete Selenium-to-Playwright conversion\n\n` +
        `import { Page, Locator, BrowserContext } from '@playwright/test';\n\n` +
        (utilityFile.content || '// Unable to auto-convert, manual review needed');
    }

    this.logEvent(jobId, 'file-conversion-complete', { file: utilityFile.path, type: 'utility' });

    const newPath      = this.mapUtilityPath(utilityFile.path, utilityFile.type);
    const dependencies = fileGraph ? this.getDependenciesForFile(utilityFile.path, fileGraph) : [];
    const dependents   = fileGraph ? this.getDependentsForFile(utilityFile.path, fileGraph)   : [];

    return {
      originalPath:     utilityFile.path,
      newPath,
      fileType:         'utility',
      originalFileType: utilityFile.type,
      content,
      conversionNotes: [
        `Converted from utility: ${utilityFile.path}`,
        `Utility type: ${utilityFile.type}`,
        `Conversion required: ${utilityFile.conversion?.required || false}`,
        `Conversion reason: ${utilityFile.conversion?.reason || 'Unknown'}`,
        `Conversion scope: ${utilityFile.conversion?.scope || 'Unknown'}`,
        `Confidence: ${utilityFile.conversion?.confidence || 0}%`,
        `Dependencies: ${dependencies.length} files`,
        `Dependents: ${dependents.length} files use this utility`,
        'Review Selenium-to-Playwright API mappings',
      ],
      dependencies,
      dependents,
      conversionMetrics: {
        originalLineCount:  utilityFile.content?.split('\n').length || 0,
        convertedLineCount: content.split('\n').length,
      },
    };
  }

  private async convertSourceFile(
    sourceFile: any,
    jobId: string,
    fileGraph?: any
  ): Promise<ConvertedFile> {
    const timer = new Timer(`convertSourceFile: ${sourceFile.path}`);
    console.log(`[converter] Converting source: ${sourceFile.path}`);
    this.logEvent(jobId, 'file-conversion-started', { file: sourceFile.path, type: 'source' });

    let content = '';
    const hasSeleniumUsage = sourceFile.conversion?.required || false;

    if (hasSeleniumUsage && this.llmGatewayClient) {
      try {
        timer.mark('build-prompt');
        const promptContent = buildSourceConversionPrompt({
          path:            sourceFile.path,
          type:            sourceFile.type,
          content:         sourceFile.content || '',
          hasSeleniumUsage,
        });

        timer.mark('before-llm');
        const raw = await this.callLLM([
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: promptContent },
        ]);
        timer.mark('after-llm');

        timer.mark('postprocess');
        content = stripMarkdownFences(raw);
        timer.mark('complete');

        console.log(`[converter] Source conversion success: ${timer.summary()}`);
      } catch (err: any) {
        console.error(`[converter] LLM failed for ${sourceFile.path}: ${err.message}`);
      }
    }

    if (!content) {
      content = hasSeleniumUsage
        ? `// Converted source from: ${sourceFile.path}\n` +
          `// Type: ${sourceFile.type}\n` +
          `// NOTE: This file uses Selenium. Review conversion carefully.\n` +
          `// TODO: Complete Selenium-to-Playwright conversion\n\n` +
          `import { Page, Locator } from '@playwright/test';\n\n` +
          (sourceFile.content || '// Unable to auto-convert, manual review needed')
        : `// Converted source from: ${sourceFile.path}\n` +
          `// Type: ${sourceFile.type}\n` +
          `// NOTE: No Selenium usage detected - preserved as-is\n\n` +
          (sourceFile.content || '// Error reading source file');
    }

    this.logEvent(jobId, 'file-conversion-complete', { file: sourceFile.path, type: 'source' });

    const newPath      = this.mapSourcePath(sourceFile.path);
    const dependencies = fileGraph ? this.getDependenciesForFile(sourceFile.path, fileGraph) : [];
    const dependents   = fileGraph ? this.getDependentsForFile(sourceFile.path, fileGraph)   : [];

    return {
      originalPath:     sourceFile.path,
      newPath,
      fileType:         'source',
      originalFileType: sourceFile.type,
      content,
      conversionNotes: [
        `Converted from source: ${sourceFile.path}`,
        `Source type: ${sourceFile.type}`,
        `Has Selenium usage: ${hasSeleniumUsage}`,
        `Conversion required: ${sourceFile.conversion?.required || false}`,
        `Conversion scope: ${sourceFile.conversion?.scope || 'Unknown'}`,
        `Confidence: ${sourceFile.conversion?.confidence || 0}%`,
        `Dependencies: ${dependencies.length} files`,
        `Dependents: ${dependents.length} files`,
        hasSeleniumUsage
          ? 'Review Selenium-to-Playwright conversions'
          : 'No Selenium conversions needed',
      ],
      dependencies,
      dependents,
      conversionMetrics: {
        originalLineCount:  sourceFile.content?.split('\n').length || 0,
        convertedLineCount: content.split('\n').length,
      },
    };
  }

  private async convertConfigFile(
    configFile: any,
    jobId: string,
    fileGraph?: any
  ): Promise<ConvertedFile> {
    const timer = new Timer(`convertConfigFile: ${configFile.path}`);
    console.log(`[converter] Converting config: ${configFile.path}`);
    this.logEvent(jobId, 'file-conversion-started', { file: configFile.path, type: 'config' });

    const fileName          = configFile.path.split('/').pop() || 'config';
    const isPackageJson     = fileName === 'package.json';
    const isPomXml          = fileName === 'pom.xml';
    const isRequirementsTxt = fileName === 'requirements.txt';
    const isBuildGradle     = fileName === 'build.gradle';
    const isDotEnv          = fileName === '.env' || fileName.startsWith('.env.');

    let content = '';

    timer.mark('determine-type');

    if (isPackageJson && configFile.content) {
      try { 
        timer.mark('before-convert');
        content = generateNewPackageJson(configFile.content, { repoName: extractRepoName(configFile.repoUrl || '') }); 
        timer.mark('after-convert');
      }
      catch (e) { console.error(`[converter] Failed to convert package.json:`, e); }
    } else if (isPomXml && configFile.content) {
      try { 
        timer.mark('before-convert');
        content = generateNewPomXml(configFile.content); 
        timer.mark('after-convert');
      }
      catch (e) { console.error(`[converter] Failed to convert pom.xml:`, e); }
    } else if (isRequirementsTxt && configFile.content) {
      try { 
        timer.mark('before-convert');
        content = generateNewRequirementsTxt(configFile.content); 
        timer.mark('after-convert');
      }
      catch (e) { console.error(`[converter] Failed to convert requirements.txt:`, e); }
    } else if (isBuildGradle && configFile.content) {
      try { 
        timer.mark('before-convert');
        content = generateNewBuildGradle(configFile.content); 
        timer.mark('after-convert');
      }
      catch (e) { console.error(`[converter] Failed to convert build.gradle:`, e); }
    } else if (isDotEnv && configFile.content) {
      try { 
        timer.mark('before-convert');
        content = generateNewDotEnv(configFile.content); 
        timer.mark('after-convert');
      }
      catch (e) { console.error(`[converter] Failed to convert .env:`, e); }
    } else if (this.llmGatewayClient) {
      try {
        timer.mark('build-prompt');
        const promptContent = buildConfigConversionPrompt({
          path:    configFile.path,
          content: configFile.content || '',
          // FIX 5: Read from scanner seleniumPatterns instead of hardcoded false
          detected: {
            hasBrowser: !!(configFile.seleniumPatterns?.browserSetupPatterns?.length),
            hasWait:    !!(configFile.seleniumPatterns?.waitStrategies?.length),
            hasDriver:  !!(configFile.seleniumPatterns?.driverConfiguration?.length),
          },
        });

        timer.mark('before-llm');
        const raw = await this.callLLM([
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: promptContent },
        ]);
        timer.mark('after-llm');

        timer.mark('postprocess');
        content = stripMarkdownFences(raw);
        timer.mark('complete');

        console.log(`[converter] Config conversion success: ${timer.summary()}`);
      } catch (err: any) {
        console.error(`[converter] LLM failed for ${configFile.path}: ${err.message}`);
      }
    }

    if (!content) {
      content =
        `# Config file converted from: ${configFile.path}\n` +
        `# NOTE: Review Selenium → Playwright changes:\n` +
        `# - Replace selenium dependencies with @playwright/test\n` +
        `# - Update browser configuration\n` +
        `# - Update environment variables (SELENIUM_* → PLAYWRIGHT_*)\n\n` +
        (configFile.content || '# Unable to auto-convert config file');
    }

    this.logEvent(jobId, 'file-conversion-complete', { file: configFile.path, type: 'config' });

    const configType   = isPackageJson ? 'npm package' : isPomXml ? 'Maven' :
                         isRequirementsTxt ? 'Python' : isBuildGradle ? 'Gradle' :
                         isDotEnv ? 'Environment variables' : 'unknown';
    const dependencies = fileGraph ? this.getDependenciesForFile(configFile.path, fileGraph) : [];
    const dependents   = fileGraph ? this.getDependentsForFile(configFile.path, fileGraph)   : [];

    return {
      originalPath:     configFile.path,
      newPath:          fileName,
      fileType:         'config',
      originalFileType: configType,
      content,
      conversionNotes: [
        `Converted from config: ${configFile.path}`,
        `Config type: ${configType}`,
        `Has Selenium dependencies: ${!!(configFile.seleniumPatterns?.driverConfiguration?.length)}`,
        `Dependencies: ${dependencies.length}`,
        `Dependents: ${dependents.length}`,
        'Review all Selenium → Playwright replacements',
        'Ensure dependency versions are compatible with your TypeScript version',
      ],
      dependencies,
      dependents,
      conversionMetrics: {
        originalLineCount:  configFile.content?.split('\n').length || 0,
        convertedLineCount: content.split('\n').length,
      },
    };
  }

  // ─── Path mapping ──────────────────────────────────────────────────────────

  private toTsFilename(originalPath: string): string {
    const base = originalPath.split('/').pop() || 'file';
    return base
      .replace(/\.(java|py|rb|cs|kt|groovy)(\.[a-z]+)?$/i, '')
      .replace(/\.(spec|test)\.(js|ts)$/i, '')
      .replace(/\.(js|ts)$/i, '')
      .concat('.ts');
  }

  private mapUtilityPath(originalPath: string, type?: string): string {
    const fileName    = this.toTsFilename(originalPath);
    const isPageObject = /page|screen|view/i.test(type || '') || /page|screen/i.test(originalPath);
    return isPageObject ? `src/pages/${fileName}` : `src/utils/${fileName}`;
  }

  private mapSourcePath(originalPath: string): string {
    const fileName = this.toTsFilename(originalPath);
    return `src/${fileName}`;
  }

  // ─── Step 3: Build scaffold ────────────────────────────────────────────────

  private buildScaffold(
    manifest: any,
    convertedFiles: ConvertedFile[],
    baseUrl: string
  ): ConvertedFile[] {
    try {
      const repoName       = extractRepoName(manifest.repoUrl || '');
      const testFileNames  = convertedFiles.map(f => f.newPath);
      const conversionDate = new Date().toISOString().split('T')[0];

      const scaffold = (path: string, content: string, fileSubType = 'scaffold'): ConvertedFile => ({
        originalPath:     '',
        newPath:          path,
        fileType:         'config',
        originalFileType: fileSubType,
        content,
        conversionNotes:  ['Auto-generated scaffold file'],
        isScaffold:       true,
      });

      const files: ConvertedFile[] = [];

      const tryAdd = (label: string, path: string, gen: () => string, subType?: string) => {
        try {
          const content = gen();
          if (!content) return;
          console.log(`[converter:scaffold] Generating ${path}...`);
          files.push(scaffold(path, content, subType));
        } catch (e) {
          console.error(`[converter:scaffold] ERROR generating ${label}:`, e);
        }
      };

      // FIX 7: Pass suiteConfig from manifest into playwright.config.ts generator
      const suiteConfig = (manifest.configFiles || [])
        .find((c: any) => c.suiteConfig)?.suiteConfig || null;

      tryAdd('playwright.config.ts',   'playwright.config.ts',   () => generatePlaywrightConfig(baseUrl, suiteConfig),                              'playwright-config');
      tryAdd('package.json',           'package.json',           () => generatePackageJson(repoName),                                               'npm-config');
      tryAdd('tsconfig.json',          'tsconfig.json',          () => generateTsConfig(),                                                          'typescript-config');
      tryAdd('.gitignore',             '.gitignore',             () => generateGitignore(),                                                         'gitignore');
      tryAdd('.env.example',           '.env.example',           () => generateEnvExample(baseUrl),                                                 'env-example');
      tryAdd('README.md',              'README.md',              () => generateReadme(repoName, manifest, testFileNames, conversionDate, baseUrl),  'readme');

      // FIX 3: Generate base fixture from actual BaseTest content if present
      const baseTestFile = (manifest.utilityFiles || []).find((f: any) =>
        f.type === 'base-class' || /base.?test|test.?base/i.test(f.path)
      );
      if (baseTestFile?.content) {
        tryAdd(
          'tests/fixtures/base.fixture.ts',
          'tests/fixtures/base.fixture.ts',
          () => generateBaseFixtureFromContent(baseTestFile),
          'test-fixture'
        );
      } else {
        tryAdd('tests/fixtures/base.fixture.ts', 'tests/fixtures/base.fixture.ts',
          () => generateBaseFixture(), 'test-fixture');
      }

      tryAdd('tests/helpers/utils.ts', 'tests/helpers/utils.ts', () => generateTestUtils(), 'test-utils');

      console.log(`[converter:scaffold] Generated ${files.length} scaffold files`);
      return files;
    } catch (error) {
      console.error(`[converter:scaffold] CRITICAL ERROR:`, error);
      return [];
    }
  }

  // ─── Observability ─────────────────────────────────────────────────────────

  private logEvent(jobId: string, eventType: string, data: any): void {
    console.log(`[observability] ${eventType}:`, data);
    if (!this.observabilityClient) return;
    this.observabilityClient.callTool({
      name: 'record_event',
      arguments: {
        jobId,
        eventType,
        agent:     'selenium-playwright-converter',
        timestamp: new Date().toISOString(),
        data:      JSON.stringify(data),
      },
    }).catch((e: any) => {
      console.warn(`[converter] logEvent failed (${eventType}):`, e?.message ?? e);
    });
  }
}

export default SeleniumPlaywrightConverter;