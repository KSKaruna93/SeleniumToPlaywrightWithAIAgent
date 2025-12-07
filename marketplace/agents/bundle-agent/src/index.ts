import { Agent, AgentMessage } from '@agentic-marketplace/sdk';
import type { AgentCapability } from '@agentic-marketplace/registry';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export class BundleAgent extends Agent {
  private mcpClient: Client | null = null;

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
    return ['bundle-analyzer'];
  }

  getDescription(): string {
    return 'Specialized agent for JavaScript bundle analysis and optimization';
  }

  async start(): Promise<void> {
    await this.connectMCP();
    await super.start();
  }

  private async connectMCP(): Promise<void> {
    const mcpServerPath = join(__dirname, '../../../mcp-servers/bundle-analyzer/dist/index.js');
    
    const transport = new StdioClientTransport({
      command: 'node',
      args: [mcpServerPath],
    });

    this.mcpClient = new Client(
      {
        name: 'bundle-agent-client',
        version: '1.0.0',
      },
      {
        capabilities: {},
      }
    );

    await this.mcpClient.connect(transport);
    console.log('✓ bundle-agent connected to bundle-analyzer MCP');
  }

  async handle(message: AgentMessage): Promise<any> {
    console.log(`[bundle-agent] Received task: ${message.task}`);

    if (message.task === 'analyze') {
      return await this.analyzeBundle(message.payload.path);
    }

    throw new Error(`Unknown task: ${message.task}`);
  }

  private async analyzeBundle(path: string): Promise<any> {
    if (!this.mcpClient) {
      throw new Error('MCP client not connected');
    }

    console.log(`[bundle-agent → bundle-analyzer MCP] Calling analyze_bundle tool...`);

    const result = await this.mcpClient.callTool({
      name: 'analyze_bundle',
      arguments: { path },
    });

    const content = (result.content as { type: string; text: string }[])[0];
    if (content.type === 'text') {
      const data = JSON.parse(content.text);
      console.log(`[bundle-analyzer MCP] Analysis complete`);
      return data;
    }

    throw new Error('Unexpected response from MCP server');
  }
}