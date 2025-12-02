#!/usr/bin/env node
import { MCPServer } from '@agentic-marketplace/sdk';
import { readFile } from 'fs/promises';
import { existsSync } from 'fs';

const server = new MCPServer('bundle-analyzer');

server.tool('analyze_bundle', async ({ path }: { path: string }) => {
  if (!existsSync(path)) {
    return {
      success: false,
      error: `File not found: ${path}`
    };
  }

  const content = await readFile(path, 'utf-8');
  const sizeKB = (Buffer.byteLength(content, 'utf-8') / 1024).toFixed(2);
  const lines = content.split('\n').length;
  
  // Simple analysis
  const hasUnusedImports = /import.*from/.test(content) && content.includes('// unused');
  const hasConsoleLog = /console\.log/.test(content);
  const sizeInKB = parseFloat(sizeKB);
  
  const recommendations = [];
  if (sizeInKB > 10) {
    recommendations.push('Bundle is large, consider optimization');
    recommendations.push('Use tree-shaking to remove unused code');
  }
  if (hasConsoleLog) {
    recommendations.push('Remove console.log statements for production');
  }
  if (hasUnusedImports) {
    recommendations.push('Remove unused imports');
  }
  if (recommendations.length === 0) {
    recommendations.push('Bundle looks good!');
  }

  return {
    success: true,
    size: `${sizeKB} KB`,
    lines,
    recommendations,
    metrics: {
      sizeBytes: Buffer.byteLength(content, 'utf-8'),
      sizeKB: parseFloat(sizeKB),
      lines,
      hasConsoleLog,
      hasUnusedImports
    }
  };
});

server.start().catch(console.error);
