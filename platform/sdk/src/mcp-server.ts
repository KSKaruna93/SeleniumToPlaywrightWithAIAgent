import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

type ToolHandler = (params: any) => Promise<any>;

export class MCPServer {
  private server: Server;
  private tools: Map<string, ToolHandler> = new Map();
  private name: string;

  constructor(name: string) {
    this.name = name;
    this.server = new Server(
      {
        name,
        version: '1.0.0',
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    this.setupHandlers();
  }

  private setupHandlers(): void {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: Array.from(this.tools.keys()).map((name) => ({
        name,
        description: `${name} tool`,
        inputSchema: {
          type: 'object',
          properties: {},
        },
      })),
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const handler = this.tools.get(request.params.name);
      if (!handler) {
        throw new Error(`Tool not found: ${request.params.name}`);
      }

      const result = await handler(request.params.arguments);
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
      };
    });
  }

  tool(name: string, handler: ToolHandler): void {
    this.tools.set(name, handler);
  }

  async start(): Promise<void> {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error(`✓ ${this.name} MCP server started`);
  }
}
