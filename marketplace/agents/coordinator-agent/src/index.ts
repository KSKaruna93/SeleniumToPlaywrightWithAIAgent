import { Agent } from '@agentic-marketplace/sdk';
import type { AgentMessage } from '@agentic-marketplace/sdk';

export class CoordinatorAgent extends Agent {
  async handle(message: AgentMessage): Promise<any> {
    console.log(`[coordinator-agent] Received task: ${message.task}`);

    if (message.task === 'optimize') {
      return await this.optimizeBundle(message.payload.path);
    }

    throw new Error(`Unknown task: ${message.task}`);
  }

  private async optimizeBundle(path: string): Promise<any> {
    console.log(`[coordinator → bundle-agent] Delegating analysis...`);

    // A2A communication: Talk to bundle-agent via NATS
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
