import assert from 'assert';
import { fork } from 'child_process';
import path from 'path';

// Helper to call the MCP server as a child process and send/receive JSON
function callMCP(tool: string, params: any = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const serverPath = path.resolve(__dirname, './src/index.ts');
    const child = fork(serverPath, [], {
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
      execArgv: ['-r', 'ts-node/register'],
    });
    child.on('message', (msg) => {
      resolve(msg);
      child.kill();
    });
    child.on('error', reject);
    child.send({ tool, params });
  });
}

async function runTests() {
  console.log('╔════════════════════════════════════════════════════════════╗');
  console.log('║         Playwright Docs MCP Server - Integration Tests     ║');
  console.log('╚════════════════════════════════════════════════════════════╝');

  // Test 1: Get docs URL
  const docsUrl = await callMCP('get_docs_url');
  assert(docsUrl.success && docsUrl.url.includes('playwright.dev/docs/api'), 'Should return Playwright docs URL');
  console.log('✓ get_docs_url returns official docs URL');

  // Test 2: Search for "launch browser"
  const search1 = await callMCP('search_docs', { query: 'launch browser' });
  assert(search1.success && search1.url.includes('launch+browser'), 'Should return search URL for "launch browser"');
  console.log('✓ search_docs returns search URL for "launch browser"');

  // Test 3: Search for "page.goto"
  const search2 = await callMCP('search_docs', { query: 'page.goto' });
  assert(search2.success && search2.url.includes('page.goto'), 'Should return search URL for "page.goto"');
  console.log('✓ search_docs returns search URL for "page.goto"');

  // Test 4: Get reference link for BrowserContext
  const ref1 = await callMCP('get_reference_link', { ref: 'BrowserContext' });
  assert(ref1.success && ref1.url.endsWith('class-browsercontext'), 'Should return reference link for BrowserContext');
  console.log('✓ get_reference_link returns link for BrowserContext');

  // Test 5: Get reference link for Page
  const ref2 = await callMCP('get_reference_link', { ref: 'Page' });
  assert(ref2.success && ref2.url.endsWith('class-page'), 'Should return reference link for Page');
  console.log('✓ get_reference_link returns link for Page');

  console.log('╔════════════════════════════════════════════════════════════╗');
  console.log('║                  ✓ All Tests Passed!                      ║');
  console.log('╚════════════════════════════════════════════════════════════╝');
}

runTests().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
