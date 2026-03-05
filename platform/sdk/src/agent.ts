import { MessageBus } from '@agentic-marketplace/message-bus';
import type { AgentMessage } from './types.js';
import type { AgentCapability } from '@agentic-marketplace/registry';

export abstract class Agent {
  protected bus: MessageBus;
  protected name: string;
  protected version: string;
  private heartbeatInterval: NodeJS.Timeout | null = null;

  constructor(name: string, bus: MessageBus, version: string = '1.0.0') {
    this.name = name;
    this.bus = bus;
    this.version = version;
  }

  async start(): Promise<void> {
    const subject = `agent.${this.name}`;
    
    // Register with registry
    await this.registerWithRegistry();

    // Start heartbeat
    this.startHeartbeat();
    
    this.bus.subscribe(subject, async (msg: AgentMessage) => {
      try {
        console.log(`[${this.name}] Received message:`, { 
          from: msg.from, 
          task: msg.task,
          requestId: msg.requestId 
        });
        
        const result = await this.handle(msg);
        
        if (msg.requestId) {
          console.log(`[${this.name}] Sending response to: response.${msg.requestId}`);
          await this.bus.publish(`response.${msg.requestId}`, {
            success: true,
            data: result
          });
        }
      } catch (error: any) {
        console.error(`[${this.name}] Error:`, error.message);
        if (msg.requestId) {
          await this.bus.publish(`response.${msg.requestId}`, {
            success: false,
            error: error.message
          });
        }
      }
    });
    
    console.log(`✓ ${this.name} started (listening on: ${subject})`);
  }

  private async registerWithRegistry(): Promise<void> {
    await this.bus.publish('registry.register', {
      name: this.name,
      version: this.version,
      capabilities: this.getCapabilities(),
      mcpServers: this.getMCPServers(),
      description: this.getDescription()
    });
  }

  private startHeartbeat(): void {
    this.heartbeatInterval = setInterval(() => {
      this.bus.publish('registry.heartbeat', { name: this.name });
    }, 3000); // Every 3 seconds
  }

  async stop(): Promise<void> {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
    }
    await this.bus.publish('registry.unregister', { name: this.name });
  }

  protected async sendMessage(to: string, payload: any): Promise<any> {
    const requestId = `${this.name}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const responseSubject = `response.${requestId}`;
    
    console.log(`[${this.name} → ${to}] Sending message`, { 
      task: payload.task, 
      requestId
    });
    
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(`Request timeout waiting for ${to}`));
      }, 15000);
      
      const responseSub = this.bus.subscribe(responseSubject, (response) => {
        clearTimeout(timeout);
        responseSub.unsubscribe();
        
        if (response.success) {
          resolve(response.data);
        } else {
          reject(new Error(response.error));
        }
      });
      
      setTimeout(() => {
        this.bus.publish(`agent.${to}`, {
          from: this.name,
          to,
          task: payload.task,
          payload: payload.payload,
          requestId
        }).catch(reject);
      }, 100);
    });
  }

  // Abstract methods for agents to implement
  abstract handle(message: AgentMessage): Promise<any>;
  abstract getCapabilities(): AgentCapability[];
  abstract getMCPServers(): string[];
  abstract getDescription(): string;
}