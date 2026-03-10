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

// ─── Public Types (imported by orchestrator) ───────────────────────────────

/** Per-file annotation attached to a low-confidence item */
export interface LowConfidenceAnnotation {
  file: string;
  confidence: number;
  issue: string;
  /** Line-level details collected during validation */
  lineDetails: Array<{ line: number; pattern: string }>;
  recommendation: string;
}

/** Full confidence report returned to the Orchestrator (step 4.4 / 4.5) */
export interface ConfidenceReport {
  totalFiles: number;
  highConfidenceFiles: number;
  lowConfidenceFiles: number;
  /** 4.3 – flagged items with annotations */
  lowConfidenceItems: LowConfidenceAnnotation[];
  /** Normalised to [0, 1] */
  overallConfidence: number;
  validationDate: string;
  /** 4.4 – human-readable summary of findings */
  summary: string;
  /** Per-file breakdown (useful for downstream reporting) */
  perFileDetails: ValidationResult[];
}

// ─── Internal Types ────────────────────────────────────────────────────────

interface ValidationResult {
  file: string;
  fileType: string;
  confidence: number;
  issues: Array<{
    severity: 'error' | 'warning' | 'info';
    category: string;
    message: string;
  }>;
  checks: {
    fileCompleteness: boolean;
    seleniumReferences: number;
    /** Raw selenium reference locations for annotation */
    seleniumReferenceLocations: Array<{ line: number; pattern: string }>;
    importsValid: number;
    importsInvalid: number;
    dependenciesIntact: boolean;
    circularDeps: string[];
  };
  recommendation: string;
}

interface CodebaseValidation {
  totalFiles: number;
  filesWithErrors: number;
  filesWithWarnings: number;
  completenessScore: number;
  seleniumReferenceCount: number;
  importConsistencyScore: number;
  dependencyIntegrityScore: number;
  overallValidationScore: number;
  summary: string;
  criticalIssues: Array<{ file: string; issue: string }>;
}

// ─── Validation Helpers ────────────────────────────────────────────────────

/**
 * Detect remaining Selenium patterns in converted code.
 * Returns per-line findings so they can be included in annotations (step 4.4).
 */
function detectSeleniumReferences(content: string): Array<{ pattern: string; line: number }> {
  const seleniumPatterns = [
    /WebDriver|WebElement/gi,
    /driver\.(get|findElement|navigate|switchTo|manage|quit|close)/gi,
    /selenium|webdriver/gi,
    /By\.(id|css|xpath|name|className|linkText|tagName)/gi,
    /new\s+(Chrome|Firefox|Edge|Safari|IE)Driver/gi,
    /\.click\(\)|\.sendKeys\(|\.getText\(|\.isDisplayed\(/gi,
    /WebDriverWait|ExpectedCondition|expectedConditions/gi,
    /Actions\(|ActionChains\(/gi,
  ];

  const findings: Array<{ pattern: string; line: number }> = [];
  const lines = content.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) continue; // skip comments
    for (const regex of seleniumPatterns) {
      regex.lastIndex = 0;
      if (regex.test(trimmed)) {
        findings.push({ pattern: trimmed, line: i + 1 });
        break; // one finding per line is enough
      }
    }
  }

  return findings;
}

/**
 * Validate import statements and require() calls.
 * Relative paths are checked against the known file list.
 */
function validateImports(
  content: string,
  filePath: string,
  allFilePaths: string[]
): { valid: number; invalid: number; issues: string[] } {
  const importRegex = /import\s+(?:{[^}]*}|[^\s]+)\s+from\s+['"`]([^'"`]+)['"`]/g;
  const requireRegex = /require\s*\(\s*['"`]([^'"`]+)['"`]\s*\)/g;

  const issues: string[] = [];
  let valid = 0;
  let invalid = 0;

  const resolve = (importPath: string): string => {
    const parts = filePath.substring(0, filePath.lastIndexOf('/')).split('/');
    for (const part of importPath.split('/')) {
      if (part === '..') parts.pop();
      else if (part !== '.') parts.push(part);
    }
    return parts.join('/');
  };

  const checkPath = (importPath: string): void => {
    if (!importPath.startsWith('.') && !importPath.startsWith('/')) {
      valid++;
      return;
    }
    const resolved = resolve(importPath);
    const exists = allFilePaths.some(
      (p) => p === resolved || p === `${resolved}.ts` || p === `${resolved}.js` || p === `${resolved}.tsx`
    );
    if (exists || importPath.includes('..')) {
      valid++;
    } else {
      invalid++;
      issues.push(`Unresolved import: ${importPath} (from ${filePath})`);
    }
  };

  let match: RegExpExecArray | null;
  while ((match = importRegex.exec(content)) !== null) checkPath(match[1]);
  while ((match = requireRegex.exec(content)) !== null) checkPath(match[1]);

  return { valid, invalid, issues };
}

/**
 * Detect circular and orphaned nodes in the dependency graph.
 */
function validateDependencyGraph(files: any[]): {
  integrityScore: number;
  circularDependencies: string[][];
  orphanedFiles: string[];
  issues: string[];
} {
  const issues: string[] = [];
  const circularDependencies: string[][] = [];
  const orphanedFiles: string[] = [];
  const fileMap = new Map(files.map((f) => [f.originalPath, f]));

  const visited  = new Set<string>();

  function hasCycle(path: string, stack: Set<string>): boolean {
    visited.add(path);
    stack.add(path);
    const file = fileMap.get(path);
    if (file?.dependencies) {
      for (const dep of file.dependencies) {
        const depPath: string = dep.file;
        if (!visited.has(depPath)) {
          if (hasCycle(depPath, stack)) return true;
        } else if (stack.has(depPath)) {
          circularDependencies.push([path, depPath]);
          issues.push(`Circular dependency: ${path} → ${depPath}`);
          return true;
        }
      }
    }
    stack.delete(path);
    return false;
  }

  for (const file of files) {
    if (!visited.has(file.originalPath)) hasCycle(file.originalPath, new Set<string>());
  }

  for (const file of files) {
    if (
      file.fileType !== 'test' &&
      file.fileType !== 'config' &&
      (!file.dependents  || file.dependents.length  === 0) &&
      (!file.dependencies || file.dependencies.length === 0)
    ) {
      orphanedFiles.push(file.originalPath);
      issues.push(`Orphaned file: ${file.originalPath} (not referenced by any other file)`);
    }
  }

  const integrityScore = Math.max(
    0,
    (1 - circularDependencies.length * 0.1 - orphanedFiles.length * 0.05) * 100
  );

  return { integrityScore, circularDependencies, orphanedFiles, issues };
}

/**
 * Verify structural completeness for each file type.
 */
function checkFileCompleteness(file: any): { complete: boolean; issues: string[] } {
  const issues: string[] = [];
  const content: string = file.content ?? '';

  if (!content.trim()) {
    return { complete: false, issues: ['File is empty'] };
  }

  if (file.fileType === 'test') {
    if (!content.includes('test(') && !content.includes('it(') && !content.includes('describe(')) {
      issues.push('Missing test function. Expected test(), it(), or describe() for Playwright tests.');
    }
    if (!content.includes('expect(') && !content.includes('assert')) {
      issues.push('Missing assertions. Test file should contain expect() or assert calls.');
    }
    if (!content.includes('page') && !content.includes('browser')) {
      issues.push('Missing page/browser fixture. Playwright tests require these fixtures.');
    }
  } else if (file.fileType === 'utility') {
    if (!content.includes('export ')) {
      issues.push('Utility file should export functions or classes.');
    }
    if (!content.includes('async') && !content.match(/function|=\s*\(/)) {
      issues.push('Utility file should contain functions or methods.');
    }
  } else if (file.fileType === 'source') {
    if (!content.includes('export ') && !content.includes('module.exports')) {
      issues.push('Source file should export something.');
    }
  } else if (file.fileType === 'config') {
    if (!content.includes('export') && !content.includes('{') && !content.includes('=')) {
      issues.push('Config file should have proper structure.');
    }
  }

  return { complete: issues.length === 0, issues };
}

// ─── Agent ─────────────────────────────────────────────────────────────────

export class SeleniumOutputValidator extends Agent {
  private filesystemMcpClient: Client | null = null;
  private llmGatewayClient:    Client | null = null;
  private observabilityClient: Client | null = null;
  private rateLimiterClient:   Client | null = null;

  getCapabilities(): AgentCapability[] {
    return [
      {
        name: 'output-validation',
        description: 'Review and validate converted Playwright files',
        inputSchema: {
          type: 'object',
          properties: {
            convertedFiles: { type: 'array',  description: 'Array of converted files' },
            jobId:          { type: 'string', description: 'Job identifier' },
          },
          required: ['convertedFiles', 'jobId'],
        },
      },
      {
        name: 'confidence-reporting',
        description: 'Generate confidence reports with per-file annotations',
        inputSchema: {
          type: 'object',
          properties: {
            validationResults: { type: 'object', description: 'Validation results' },
          },
          required: ['validationResults'],
        },
      },
    ];
  }

  getMCPServers(): string[] {
    return ['filesystem-mcp', 'llm-gateway', 'observability-logger', 'rate-limiter'];
  }

  getDescription(): string {
    return 'Specialist agent for validating converted Playwright files and generating annotated confidence reports';
  }

  async start(): Promise<void> {
    await super.start();
    await this.connectMCP();
  }

  private async connectMCP(): Promise<void> {
    const tryConnect = async (
      label: string,
      serverPath: string,
      clientName: string,
      setter: (c: Client) => void
    ): Promise<void> => {
      try {
        const transport = new StdioClientTransport({ command: 'node', args: [serverPath] });
        const client = new Client({ name: clientName, version: '1.0.0' }, { capabilities: {} });
        await client.connect(transport);
        setter(client);
        console.log(`✓ validator connected to ${label}`);
      } catch (error) {
        console.warn(`⚠ Could not connect to ${label}:`, error);
      }
    };

    await tryConnect(
      'filesystem-mcp',
      join(__dirname, '../../../mcp-servers/filesystem-mcp/dist/index.js'),
      'validator-filesystem-client',
      (c) => (this.filesystemMcpClient = c)
    );
    await tryConnect(
      'llm-gateway',
      join(__dirname, '../../../mcp-servers/llm-gateway/dist/index.js'),
      'validator-llm-client',
      (c) => (this.llmGatewayClient = c)
    );
    await tryConnect(
      'observability-logger',
      join(__dirname, '../../../mcp-servers/observability-logger/dist/index.js'),
      'validator-observability-client',
      (c) => (this.observabilityClient = c)
    );
    await tryConnect(
      'rate-limiter',
      join(__dirname, '../../../mcp-servers/rate-limiter/dist/index.js'),
      'validator-rate-limiter-client',
      (c) => (this.rateLimiterClient = c)
    );
  }

  // ─── Message Handler ────────────────────────────────────────────────────

  async handle(message: AgentMessage): Promise<any> {
    console.log(`[validator] Received task: ${message.task}`);

    let result: any;
    switch (message.task) {
      case 'validate':
        result = await this.validateConvertedFiles(message.payload.convertedFiles, message.payload.jobId);
        break;
      case 'validate-codebase':
        result = await this.validateCodebaseCompleteness(message.payload.convertedFiles, message.payload.jobId);
        break;
      case 'generate-report':
        result = await this.generateConfidenceReport(message.payload.validationResults);
        break;
      default:
        throw new Error(`Unknown task: ${message.task}`);
    }

    // Publish result directly to replyTo subject when orchestrator uses busRequest pattern
    const replyTo: string | undefined = (message as any).replyTo;
    if (replyTo) {
      try {
        await (this as any).bus.publish(replyTo, result);
        console.log(`[validator] Published result to ${replyTo}`);
      } catch (err: any) {
        console.warn(`[validator] Failed to publish to replyTo ${replyTo}:`, err?.message);
      }
    }

    return result;
  }

  // ─── Step 4.2 – Validate converted files ──────────────────────────────

  private async validateConvertedFiles(convertedFiles: any[], jobId: string): Promise<any> {
    console.log(`[validator] Validating ${convertedFiles.length} converted files in parallel...`);

    try {
      this.logEvent(jobId, 'validation-started', { fileCount: convertedFiles.length });

      const allFilePaths = convertedFiles.map((f) => f.newPath);

      // 4.2 — batched parallel validation (concurrency-limited to avoid overwhelming LLM gateway)
      const VALIDATION_CONCURRENCY = parseInt(process.env.VALIDATION_CONCURRENCY || '5', 10);
      console.log(`[validator] Validating with concurrency=${VALIDATION_CONCURRENCY}`);

      const validationResults: ValidationResult[] = [];
      for (let i = 0; i < convertedFiles.length; i += VALIDATION_CONCURRENCY) {
        const batch = convertedFiles.slice(i, i + VALIDATION_CONCURRENCY);
        console.log(`[validator] Batch ${Math.floor(i / VALIDATION_CONCURRENCY) + 1}/${Math.ceil(convertedFiles.length / VALIDATION_CONCURRENCY)} (files ${i + 1}–${Math.min(i + VALIDATION_CONCURRENCY, convertedFiles.length)})`);
        const batchResults = await Promise.all(
          batch.map(async (file) => {
            this.logEvent(jobId, 'file-validation-started', { file: file.newPath });
            const result = await this.validateFile(file, jobId, allFilePaths);
            this.logEvent(jobId, 'file-validation-complete', {
              file: file.newPath,
              confidence: result.confidence,
              issueCount: result.issues.length,
            });
            return result;
          })
        );
        validationResults.push(...batchResults);
      }

      // 4.3 — Flag low-confidence conversions
      const LOW_CONFIDENCE_THRESHOLD = 0.8;
      const lowConfidenceItems: LowConfidenceAnnotation[] = validationResults
        .filter((v) => v.confidence < LOW_CONFIDENCE_THRESHOLD)
        .map((v) => ({
          file: v.file,
          confidence: v.confidence,
          issue: v.issues
            .filter((i) => i.severity !== 'info')
            .map((i) => `[${i.severity}] ${i.category}: ${i.message}`)
            .join(' | '),
          lineDetails: v.checks.seleniumReferenceLocations,
          recommendation: v.recommendation,
        }));

      if (lowConfidenceItems.length > 0) {
        console.warn(
          `[validator] ${lowConfidenceItems.length} file(s) flagged as low-confidence (< ${LOW_CONFIDENCE_THRESHOLD})`
        );
        this.logEvent(jobId, 'low-confidence-flagged', {
          count: lowConfidenceItems.length,
          files: lowConfidenceItems.map((i) => i.file),
        });
      }

      // 4.4 — Build annotated confidence report
      const report = await this.generateConfidenceReport({
        validationResults,
        lowConfidenceItems,
        totalFiles: convertedFiles.length,
      });

      this.logEvent(jobId, 'validation-complete', {
        overallConfidence: report.overallConfidence,
        lowConfidenceCount: lowConfidenceItems.length,
      });

      // 4.5 — Return report to Orchestrator
      return { success: true, data: report };

    } catch (error: any) {
      this.logEvent(jobId, 'validation-error', { error: error.message });
      return { success: false, error: error.message };
    }
  }

  // ─── Per-file validation ───────────────────────────────────────────────

  private async validateFile(file: any, jobId: string, allFilePaths: string[]): Promise<ValidationResult> {
    const issues: ValidationResult['issues'] = [];
    let confidence = 1.0;
    const content: string = file.content ?? '';

    // ── package.json checks ──────────────────────────────────────────────
    if (file.newPath?.endsWith('package.json')) {
      try {
        const pkg = JSON.parse(content || '{}');
        const dependencies    = pkg.dependencies    ?? {};
        const devDependencies = pkg.devDependencies ?? {};
        const allDeps = { ...dependencies, ...devDependencies };

        // Must have @playwright/test
        if (!('@playwright/test' in devDependencies) && !('playwright' in dependencies)) {
          issues.push({ severity: 'error', category: 'dependency', message: 'Missing @playwright/test in devDependencies.' });
          confidence -= 0.2;
        }
        // Should have TypeScript
        if (!('typescript' in devDependencies)) {
          issues.push({ severity: 'warning', category: 'dependency', message: 'Missing typescript in devDependencies.' });
          confidence -= 0.1;
        }
        // Must NOT have Selenium/WebDriver
        for (const dep of Object.keys(allDeps)) {
          if (/selenium|webdriver/i.test(dep)) {
            issues.push({ severity: 'error', category: 'dependency', message: `Selenium dependency must be removed: ${dep}` });
            confidence -= 0.2;
          }
        }
        // build script
        const buildScript: string = pkg.scripts?.build ?? '';
        if (!buildScript) {
          issues.push({ severity: 'warning', category: 'build', message: 'No build script found in package.json.' });
          confidence -= 0.1;
        } else if (!/tsc|playwright/.test(buildScript)) {
          issues.push({ severity: 'warning', category: 'build', message: 'Build script does not invoke tsc or playwright.' });
          confidence -= 0.05;
        }
      } catch (e: any) {
        issues.push({ severity: 'error', category: 'dependency', message: `Invalid package.json: ${e?.message ?? e}` });
        confidence -= 0.3;
      }
    }

    // ── tsconfig.json checks ─────────────────────────────────────────────
    if (file.newPath?.endsWith('tsconfig.json')) {
      try {
        const tsconfig = JSON.parse(content || '{}');
        const co = tsconfig.compilerOptions ?? {};

        const required: Array<{ key: string; expected: unknown }> = [
          { key: 'strict',          expected: true },
          { key: 'esModuleInterop', expected: true },
          { key: 'skipLibCheck',    expected: true },
        ];
        for (const { key, expected } of required) {
          if (!(key in co)) {
            issues.push({ severity: 'warning', category: 'tsconfig', message: `Missing compilerOption: ${key}` });
            confidence -= 0.05;
          } else if (co[key] !== expected) {
            issues.push({ severity: 'warning', category: 'tsconfig', message: `compilerOption ${key} should be ${expected}` });
            confidence -= 0.05;
          }
        }
        if (!/commonjs|NodeNext/i.test(co.module ?? '')) {
          issues.push({ severity: 'warning', category: 'tsconfig', message: 'compilerOption module should be CommonJS or NodeNext' });
          confidence -= 0.05;
        }
        if (!co.outDir) {
          issues.push({ severity: 'warning', category: 'tsconfig', message: 'Missing outDir in compilerOptions.' });
          confidence -= 0.05;
        }
        if (!co.rootDir) {
          issues.push({ severity: 'warning', category: 'tsconfig', message: 'Missing rootDir in compilerOptions.' });
          confidence -= 0.05;
        }
      } catch (e: any) {
        issues.push({ severity: 'error', category: 'tsconfig', message: `Invalid tsconfig.json: ${e?.message ?? e}` });
        confidence -= 0.2;
      }
    }

    // ── 1. File completeness ─────────────────────────────────────────────
    const { complete, issues: completenessIssues } = checkFileCompleteness(file);
    if (!complete) {
      for (const msg of completenessIssues) {
        issues.push({ severity: 'error', category: 'completeness', message: msg });
      }
      confidence -= 0.2;
    }

    // ── 2. Selenium references ───────────────────────────────────────────
    const seleniumRefs = detectSeleniumReferences(content);
    if (seleniumRefs.length > 0) {
      issues.push({
        severity: 'error',
        category: 'selenium-reference',
        message: `${seleniumRefs.length} Selenium reference(s) remain — conversion incomplete`,
      });
      confidence -= Math.min(0.4, seleniumRefs.length * 0.05);

      for (const ref of seleniumRefs.slice(0, 5)) {
        issues.push({
          severity: 'info',
          category: 'selenium-detail',
          message: `Line ${ref.line}: ${ref.pattern.substring(0, 120)}`,
        });
      }
    }

    // ── 3. Import validation ─────────────────────────────────────────────
    const { valid, invalid, issues: importIssues } = validateImports(content, file.newPath, allFilePaths);
    if (invalid > 0) {
      issues.push({
        severity: 'warning',
        category: 'import-consistency',
        message: `${invalid} import(s) could not be resolved (valid: ${valid}, invalid: ${invalid})`,
      });
      confidence -= Math.min(0.3, invalid * 0.05);
    }
    for (const msg of importIssues.slice(0, 3)) {
      issues.push({ severity: 'warning', category: 'import-detail', message: msg });
    }

    // ── 4. Dependency integrity ──────────────────────────────────────────
    const deps: any[] = file.dependencies ?? [];
    for (const dep of deps) {
      const exists = allFilePaths.some(
        (p) => p === dep.file || p === `${dep.file}.ts` || p === `${dep.file}.js`
      );
      if (!exists) {
        issues.push({ severity: 'warning', category: 'dependency-integrity', message: `Dependency not found: ${dep.file}` });
        confidence -= 0.1;
      }
    }

    // ── 5. Circular dependency check ─────────────────────────────────────
    const circularDeps: string[] = [];
    for (const dep of deps) {
      if (file.dependents?.includes(dep.file)) {
        circularDeps.push(dep.file);
        issues.push({ severity: 'warning', category: 'circular-dependency', message: `Circular dependency with ${dep.file}` });
        confidence -= 0.15;
      }
    }

    // ── 6. LLM quality assessment (opt-in via VALIDATOR_LLM_ASSESSMENT=true) ──
    // Disabled by default — calling LLM per-file in parallel causes timeouts on large repos.
    const llmAssessmentEnabled = process.env.VALIDATOR_LLM_ASSESSMENT === 'true';
    if (llmAssessmentEnabled && this.llmGatewayClient && content.length > 50 && confidence > 0.5) {
      try {
        const assessmentResult = await this.llmGatewayClient.callTool({
          name: 'reason',
          arguments: {
            prompt: `Assess the quality of this converted Playwright code and return JSON with an "issues" array (strings):\n\n${content.substring(0, 600)}...`,
          },
        });

        const raw = (assessmentResult.content as { type: string; text: string }[])[0]?.text ?? '{}';
        const assessment = JSON.parse(raw.replace(/```json|```/g, '').trim());

        if (Array.isArray(assessment.issues)) {
          for (const issue of assessment.issues) {
            issues.push({
              severity: 'warning',
              category: 'code-quality',
              message: typeof issue === 'string' ? issue : JSON.stringify(issue),
            });
          }
          confidence -= Math.min(0.15, assessment.issues.length * 0.05);
        }
      } catch (error) {
        console.warn(`[validator] LLM assessment skipped for ${file.newPath}:`, error);
      }
    }

    // Clamp confidence to [0, 1]
    confidence = Math.max(0, Math.min(1, confidence));

    const recommendation =
      confidence >= 0.9 ? '✓ Ready for testing'         :
      confidence >= 0.8 ? '⚠ Ready with minor review'   :
      confidence >= 0.6 ? '⚠ Manual review recommended' :
                          '✗ Requires significant review';

    return {
      file: file.newPath,
      fileType: file.fileType ?? 'unknown',
      confidence,
      issues,
      checks: {
        fileCompleteness:           complete,
        seleniumReferences:         seleniumRefs.length,
        seleniumReferenceLocations: seleniumRefs,
        importsValid:               valid,
        importsInvalid:             invalid,
        dependenciesIntact:         deps.every((dep) =>
          allFilePaths.some((p) => p === dep.file || p === `${dep.file}.ts`)
        ),
        circularDeps,
      },
      recommendation,
    };
  }

  // ─── Step 4.4 – Build annotated confidence report ──────────────────────

  private async generateConfidenceReport(validationData: any): Promise<ConfidenceReport> {
    const validationResults: ValidationResult[] = validationData.validationResults ?? [];
    const lowConfidenceItems: LowConfidenceAnnotation[] = validationData.lowConfidenceItems ?? [];
    const totalFiles: number = validationData.totalFiles ?? validationResults.length;

    const highConfidenceFiles = validationResults.filter((r) => r.confidence >= 0.8).length;
    const lowConfidenceFiles  = validationResults.filter((r) => r.confidence <  0.8).length;

    const overallConfidence =
      validationResults.length > 0
        ? Math.round(
            (validationResults.reduce((sum, r) => sum + r.confidence, 0) / validationResults.length) * 100
          ) / 100
        : 0;

    const totalSeleniumRefs = validationResults.reduce(
      (sum, r) => sum + r.checks.seleniumReferences, 0
    );
    const totalErrors = validationResults.reduce(
      (sum, r) => sum + r.issues.filter((i) => i.severity === 'error').length, 0
    );
    const totalWarnings = validationResults.reduce(
      (sum, r) => sum + r.issues.filter((i) => i.severity === 'warning').length, 0
    );

    // 4.4 — Human-readable annotated summary
    const summary = [
      `Validation complete — ${totalFiles} file(s) processed.`,
      `  Overall confidence : ${(overallConfidence * 100).toFixed(1)}%`,
      `  High-confidence    : ${highConfidenceFiles} file(s)`,
      `  Low-confidence     : ${lowConfidenceFiles} file(s) (flagged for review)`,
      `  Total errors       : ${totalErrors}`,
      `  Total warnings     : ${totalWarnings}`,
      `  Selenium refs left : ${totalSeleniumRefs}`,
      ...(lowConfidenceItems.length > 0
        ? [
            '',
            'Files requiring human review:',
            ...lowConfidenceItems.map(
              (item) =>
                `  • ${item.file} (confidence: ${(item.confidence * 100).toFixed(1)}%) — ${item.recommendation}`
            ),
          ]
        : ['', 'All files passed confidence threshold.']),
    ].join('\n');

    return {
      totalFiles,
      highConfidenceFiles,
      lowConfidenceFiles,
      lowConfidenceItems,
      overallConfidence,
      validationDate: new Date().toISOString(),
      summary,
      perFileDetails: validationResults,
    };
  }

  // ─── Codebase-level validation ─────────────────────────────────────────

  private async validateCodebaseCompleteness(
    convertedFiles: any[],
    jobId: string
  ): Promise<CodebaseValidation> {
    console.log(`[validator] Validating codebase completeness for ${convertedFiles.length} file(s)...`);
    this.logEvent(jobId, 'codebase-validation-started', { fileCount: convertedFiles.length });

    try {
      const allFilePaths = convertedFiles.map((f) => f.newPath);
      const validationResults = await Promise.all(
        convertedFiles.map((file) => this.validateFile(file, jobId, allFilePaths))
      );

      const { integrityScore, circularDependencies, orphanedFiles, issues: graphIssues } =
        validateDependencyGraph(convertedFiles);

      const filesWithErrors   = validationResults.filter((v) => v.issues.some((i) => i.severity === 'error')).length;
      const filesWithWarnings = validationResults.filter((v) => v.issues.some((i) => i.severity === 'warning')).length;
      const totalSelenium     = validationResults.reduce((s, v) => s + v.checks.seleniumReferences, 0);

      const importConsistencyScore =
        validationResults.length > 0
          ? (validationResults.reduce(
              (sum, v) => sum + (v.checks.importsInvalid === 0 ? 1 : Math.max(0, 1 - v.checks.importsInvalid * 0.1)),
              0
            ) /
              validationResults.length) *
            100
          : 100;

      const completenessScore =
        validationResults.length > 0
          ? (validationResults.filter((v) => v.checks.fileCompleteness).length / validationResults.length) * 100
          : 0;

      const overallValidationScore =
        Math.round(
          ((completenessScore    * 0.30) +
           (importConsistencyScore * 0.30) +
           (integrityScore        * 0.25) +
           (Math.max(0, 100 - totalSelenium * 5) * 0.15)) /
          100 * 100
        ) / 100;

      const criticalIssues = [
        ...validationResults.flatMap((v) =>
          v.issues
            .filter((i) => i.severity === 'error')
            .map((i) => ({ file: v.file, issue: `${i.category}: ${i.message}` }))
        ),
        ...graphIssues.map((issue) => ({ file: 'dependency-graph', issue })),
      ].slice(0, 10);

      const summary = [
        `Codebase validation complete:`,
        `  Files total          : ${convertedFiles.length}`,
        `  Files with errors    : ${filesWithErrors}`,
        `  Files with warnings  : ${filesWithWarnings}`,
        `  Selenium refs found  : ${totalSelenium}`,
        `  Circular deps        : ${circularDependencies.length}`,
        `  Orphaned files       : ${orphanedFiles.length}`,
        `  Overall score        : ${overallValidationScore}/100`,
      ].join('\n');

      const result: CodebaseValidation = {
        totalFiles: convertedFiles.length,
        filesWithErrors,
        filesWithWarnings,
        completenessScore,
        seleniumReferenceCount: totalSelenium,
        importConsistencyScore,
        dependencyIntegrityScore: integrityScore,
        overallValidationScore,
        summary,
        criticalIssues,
      };

      this.logEvent(jobId, 'codebase-validation-complete', {
        overallScore: result.overallValidationScore,
        errors:       filesWithErrors,
        warnings:     filesWithWarnings,
      });

      return result;

    } catch (error: any) {
      this.logEvent(jobId, 'codebase-validation-error', { error: error.message });
      throw error;
    }
  }

  // ─── Observability ─────────────────────────────────────────────────────

  private logEvent(jobId: string, eventType: string, data: any): void {
    // Fire-and-forget — observability must never block the validation pipeline.
    console.log(`[observability] ${eventType}:`, data);
    if (!this.observabilityClient) return;
    this.observabilityClient.callTool({
      name: 'record_event',
      arguments: {
        jobId,
        eventType,
        agent: 'selenium-output-validator',
        timestamp: new Date().toISOString(),
        data: JSON.stringify(data),
      },
    }).catch((error: any) => {
      console.warn(`[validator] logEvent failed (${eventType}):`, error?.message ?? error);
    });
  }
}

export default SeleniumOutputValidator;