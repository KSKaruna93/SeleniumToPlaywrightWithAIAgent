export interface AgentCapability {
    name: string;
    description: string;
    inputSchema?: any;
    outputSchema?: any;
  }
  
  export interface AgentMetadata {
    name: string;
    version: string;
    capabilities: AgentCapability[];
    mcpServers?: string[];
    description?: string;
    status: 'online' | 'offline' | 'error';
    lastHeartbeat?: Date;
  }
  
  export interface MCPServerMetadata {
    name: string;
    version: string;
    tools: string[];
    path: string;
  }
  
  export interface DiscoveryQuery {
    capability?: string;
    name?: string;
    status?: 'online' | 'offline' | 'error';
  }
  