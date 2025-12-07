import { Agent, AgentMessage } from '@agentic-marketplace/sdk';
import type { AgentCapability } from '@agentic-marketplace/registry';

export class CoordinatorAgent extends Agent {
  getCapabilities(): AgentCapability[] {
    return [
      {
        name: 'bundle-optimization',
        description: 'Coordinate bundle optimization workflows across multiple specialized agents',
        inputSchema: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Path to the bundle file' },
            optimizationLevel: { type: 'string', enum: ['basic', 'aggressive'], default: 'basic' }
          },
          required: ['path']
        }
      },
      {
        name: 'workflow-orchestration',
        description: 'Orchestrate complex multi-agent workflows'
      }
    ];
  }

  getMCPServers(): string[] {
    return []; // Coordinator doesn't use MCP directly
  }

  getDescription(): string {
    return 'Orchestrator agent that coordinates complex workflows across specialized agents';
  }

  async handle(message: AgentMessage): Promise<any> {
    console.log(`[coordinator-agent] Received task: ${message.task}`);

    if (message.task === 'optimize') {
      return await this.optimizeBundle(message.payload.path);
    }

    throw new Error(`Unknown task: ${message.task}`);
  }

  private async optimizeBundle(path: string): Promise<any> {
    console.log(`[coordinator → bundle-agent] Delegating analysis...`);

    const analysis = await this.sendMessage('bundle-agent', {
      task: 'analyze',
      path,
    });

    console.log(`[bundle-agent → coordinator] Analysis complete`);

    return {
      status: 'complete',
      analysis,
      summary: this.generateSummary(analysis),
    };
  }

  private generateSummary(analysis: any): string {
    if (!analysis.success) {
      return `❌ Analysis failed: ${analysis.error}`;
    }

    const { size, lines, recommendations } = analysis;
    return `
Bundle Analysis Summary:
━━━━━━━━━━━━━━━━━━━━━━━━━━
Size: ${size}
Lines: ${lines}

Recommendations:
${recommendations.map((r: string) => `• ${r}`).join('\n')}
    `.trim();
  }
}