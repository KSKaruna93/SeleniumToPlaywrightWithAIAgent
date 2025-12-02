export interface AgentMessage {
    from: string;
    to: string;
    task: string;
    payload: any;
    requestId?: string;
  }
  
  export interface MCPToolCall {
    server: string;
    tool: string;
    params: any;
  }
  
  export interface MCPToolResult {
    success: boolean;
    data?: any;
    error?: string;
  }
  