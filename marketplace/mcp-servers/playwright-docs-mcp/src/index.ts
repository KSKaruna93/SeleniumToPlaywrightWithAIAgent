import { MCPServer } from '@agentic-marketplace/sdk';

const server = new MCPServer('playwright-docs-mcp');

// Tool: Get official Playwright API docs URL
server.tool('get_docs_url', async () => {
  return {
    success: true,
    url: 'https://playwright.dev/docs/api/class-playwright',
    message: 'Official Playwright API docs URL.'
  };
});

// Tool: Search Playwright API docs (delegates to official docs site search)
server.tool('search_docs', async ({ query }: { query: string }) => {
  // This implementation simply returns the official docs search URL with the query.
  // For more advanced search, scraping or API integration would be required.
  const searchUrl = `https://playwright.dev/docs/api/class-playwright?q=${encodeURIComponent(query)}`;
  return {
    success: true,
    url: searchUrl,
    message: `Search Playwright API docs for: ${query}`
  };
});

// Tool: Get direct link to a specific Playwright API class or method
server.tool('get_reference_link', async ({ ref }: { ref: string }) => {
  // This simply constructs a URL fragment for the reference
  // Example: ref = 'BrowserContext' => https://playwright.dev/docs/api/class-browsercontext
  const base = 'https://playwright.dev/docs/api/class-';
  const url = base + ref.toLowerCase();
  return {
    success: true,
    url,
    message: `Direct link to Playwright API reference for: ${ref}`
  };
});

server.start();
