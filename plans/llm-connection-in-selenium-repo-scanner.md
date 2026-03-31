# LLM Connection in Selenium Repo Scanner

## 1. How the LLM Connection is Established

The Selenium Repo Scanner agent establishes a connection to the LLM (Large Language Model) via the `llm-gateway` MCP (Model Context Protocol) server. This is handled in the [`marketplace/agents/selenium-repo-scanner/src/index.ts`](marketplace/agents/selenium-repo-scanner/src/index.ts) file, primarily in the `connectMCP` method of the `SeleniumRepoScanner` class.

**Key steps:**
- The agent creates a new `StdioClientTransport` to launch the `llm-gateway` MCP server as a subprocess using Node.js.
- It instantiates a `Client` for the LLM gateway.
- The client connects to the LLM gateway using the transport.
- The connection is logged for observability.

**Relevant code excerpt:**
```ts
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
```

## 2. LLM Connection Flow (Mermaid Diagram)

```mermaid
graph TD
  A[SeleniumRepoScanner Agent] -- start() --> B[connectMCP()]
  B --> C[Create StdioClientTransport for llm-gateway]
  C --> D[Instantiate LLM Gateway Client]
  D --> E[Connect Client to llm-gateway MCP]
  E --> F[llmGatewayClient ready for LLM calls]
```

## 3. How the LLM is Used During Repo Scan

- During repository scanning, the agent reads code files and sends their content to the LLM via the `llm-gateway` for analysis.
- The LLM is used to:
  - Analyze test files for intent and structure
  - Analyze utility/source/config files for Selenium usage, conversion requirements, and patterns
- The agent calls the LLM using the `reason` tool, passing a prompt constructed for the file type.
- The LLM's response is parsed and used to populate the migration manifest.

**Example usage:**
```ts
const intentResult = await this.callToolWithTimeout(
  this.llmGatewayClient,
  'reason',
  { prompt: getAnalyzeSeleninumTestPrompt(fileContent) },
  30000
);
```

## 4. Next Steps
- Confirm if you need a deeper technical breakdown (e.g., error handling, message formats, or LLM prompt details).
- Let me know if you want this documented elsewhere or need a sequence diagram for the LLM call lifecycle.
