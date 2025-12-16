import { Agent, AgentMessage } from '@agentic-marketplace/sdk';
import type { AgentCapability } from '@agentic-marketplace/registry';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export class BundleAgent extends Agent {
  private bundleAnalyzerClient: Client | null = null;
  private llmGatewayClient: Client | null = null;

  getCapabilities(): AgentCapability[] {
    return [
      {
        name: 'bundle-analysis',
        description: 'Analyze JavaScript bundles for size, performance, and optimization opportunities',
        inputSchema: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path to the bundle file' }
          },
          required: ['path']
        }
      }
    ];
  }

  getMCPServers(): string[] {
    return ['bundle-analyzer', 'llm-gateway'];
  }

  getDescription(): string {
    return 'Specialized agent for JavaScript bundle analysis and optimization';
  }

  async start(): Promise<void> {
    await this.connectMCP();
    await super.start();
  }

  private async connectMCP(): Promise<void> {
    // Connect to bundle-analyzer MCP
    const bundleAnalyzerPath = join(__dirname, '../../../mcp-servers/bundle-analyzer/dist/index.js');
    const bundleAnalyzerTransport = new StdioClientTransport({
      command: 'node',
      args: [bundleAnalyzerPath],
    });

    this.bundleAnalyzerClient = new Client(
      {
        name: 'bundle-agent-client',
        version: '1.0.0',
      },
      {
        capabilities: {},
      }
    );

    await this.bundleAnalyzerClient.connect(bundleAnalyzerTransport);
    console.log('✓ bundle-agent connected to bundle-analyzer MCP');

    // Connect to llm-gateway MCP
    const llmGatewayPath = join(__dirname, '../../../mcp-servers/llm-gateway/dist/index.js');
    const llmGatewayTransport = new StdioClientTransport({
      command: 'node',
      args: [llmGatewayPath],
    });

    this.llmGatewayClient = new Client(
      {
        name: 'bundle-agent-llm-client',
        version: '1.0.0',
      },
      {
        capabilities: {},
      }
    );

    await this.llmGatewayClient.connect(llmGatewayTransport);
    console.log('✓ bundle-agent connected to llm-gateway MCP');
  }

  async handle(message: AgentMessage): Promise<any> {
    console.log(`[bundle-agent] Received task: ${message.task}`);

    if (message.task === 'analyze') {
      return await this.analyzeBundle(message.payload.path);
    }

    throw new Error(`Unknown task: ${message.task}`);
  }

  private async analyzeBundle(path: string): Promise<any> {
    if (!this.bundleAnalyzerClient || !this.llmGatewayClient) {
      throw new Error('MCP clients not connected');
    }

    console.log(`[bundle-agent → bundle-analyzer MCP] Calling analyze_bundle tool...`);

    // Step 1: Get raw analysis from bundle-analyzer
    const bundleResult = await this.bundleAnalyzerClient.callTool({
      name: 'analyze_bundle',
      arguments: { path },
    });

    // Parse the bundle analysis result
    const bundleContent = (bundleResult.content as { type: string; text: string }[])[0];
    if (bundleContent.type !== 'text') {
      throw new Error('Unexpected response format from bundle-analyzer');
    }
    const bundleData = JSON.parse(bundleContent.text);
    console.log(`[bundle-analyzer MCP] Raw analysis complete`);

    // Step 2: Use LLM to interpret and provide recommendations
    console.log(`[bundle-agent → llm-gateway MCP] Calling chat tool...`);
    const llmResult = await this.llmGatewayClient.callTool({
      name: 'chat',
      arguments: {
        messages: JSON.stringify([
          { 
            role: 'system', 
            content: 'You are a JavaScript performance expert.' 
          },
          { 
            role: 'user', 
            content: `Analyze this bundle analysis data: ${JSON.stringify(bundleData)} and give me the top 3 optimization opportunities` 
          }
        ])
      }
    });

    // Parse the LLM response
    const llmContent = (llmResult.content as { type: string; text: string }[])[0];
    if (llmContent.type !== 'text') {
      throw new Error('Unexpected response format from llm-gateway');
    }
    const llmData = JSON.parse(llmContent.text);
    console.log(`[llm-gateway MCP] Analysis complete`, llmData);

    // Combine both results
    // llmData.content contains the actual LLM response text
    return {
      ...bundleData,
      llmRecommendations: llmData.content || llmData,
      usage: llmData.usage
    };
  }
}