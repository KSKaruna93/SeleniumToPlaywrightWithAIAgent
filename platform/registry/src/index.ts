import { MessageBus } from '@agentic-marketplace/message-bus';
import type { AgentMetadata, MCPServerMetadata, DiscoveryQuery, AgentCapability } from './types.js';

export * from './types.js';

export class AgentRegistry {
  private agents: Map<string, AgentMetadata> = new Map();
  private mcpServers: Map<string, MCPServerMetadata> = new Map();
  private bus: MessageBus;
  private heartbeatInterval: NodeJS.Timeout | null = null;

  constructor(bus: MessageBus) {
    this.bus = bus;
  }

  async start(): Promise<void> {
    // Listen for agent registrations
    this.bus.subscribe('registry.register', async (data) => {
      await this.registerAgent(data);
    });

    // Listen for agent unregistrations
    this.bus.subscribe('registry.unregister', async (data) => {
      this.unregisterAgent(data.name);
    });

    // Listen for discovery requests
    this.bus.subscribe('registry.discover', async (data) => {
      const agents = this.discover(data.query);
      if (data.requestId) {
        await this.bus.publish(`response.${data.requestId}`, {
          success: true,
          data: agents
        });
      }
    });

    // Listen for heartbeats
    this.bus.subscribe('registry.heartbeat', async (data) => {
      this.updateHeartbeat(data.name);
    });

    // Start heartbeat monitor (mark agents offline after 10s)
    this.startHeartbeatMonitor();

    console.log('✓ Agent Registry started');
  }

  private async registerAgent(metadata: Omit<AgentMetadata, 'status' | 'lastHeartbeat'>): Promise<void> {
    const agentData: AgentMetadata = {
      ...metadata,
      status: 'online',
      lastHeartbeat: new Date()
    };

    this.agents.set(metadata.name, agentData);
    
    console.log(`✓ Registered agent: ${metadata.name}`, {
      capabilities: metadata.capabilities.map(c => c.name),
      mcpServers: metadata.mcpServers || []
    });

    // Broadcast agent registered event
    await this.bus.publish('registry.agent-registered', agentData);
  }

  private unregisterAgent(name: string): void {
    this.agents.delete(name);
    console.log(`✓ Unregistered agent: ${name}`);
  }

  private updateHeartbeat(name: string): void {
    const agent = this.agents.get(name);
    if (agent) {
      agent.lastHeartbeat = new Date();
      agent.status = 'online';
    }
  }

  discover(query?: DiscoveryQuery): AgentMetadata[] {
    let results = Array.from(this.agents.values());

    if (query?.name) {
      results = results.filter(a => a.name === query.name);
    }

    if (query?.capability) {
      results = results.filter(a => 
        a.capabilities.some(c => c.name === query.capability)
      );
    }

    if (query?.status) {
      results = results.filter(a => a.status === query.status);
    }

    return results;
  }

  registerMCPServer(metadata: MCPServerMetadata): void {
    this.mcpServers.set(metadata.name, metadata);
    console.log(`✓ Registered MCP server: ${metadata.name}`, {
      tools: metadata.tools
    });
  }

  getMCPServer(name: string): MCPServerMetadata | undefined {
    return this.mcpServers.get(name);
  }

  listAgents(): AgentMetadata[] {
    return Array.from(this.agents.values());
  }

  listMCPServers(): MCPServerMetadata[] {
    return Array.from(this.mcpServers.values());
  }

  private startHeartbeatMonitor(): void {
    this.heartbeatInterval = setInterval(() => {
      const now = Date.now();
      for (const [name, agent] of this.agents.entries()) {
        if (agent.lastHeartbeat) {
          const timeSinceHeartbeat = now - agent.lastHeartbeat.getTime();
          if (timeSinceHeartbeat > 10000) { // 10 seconds
            agent.status = 'offline';
            console.log(`⚠️  Agent ${name} marked offline (no heartbeat)`);
          }
        }
      }
    }, 5000); // Check every 5 seconds
  }

  async stop(): Promise<void> {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
    }
  }
}