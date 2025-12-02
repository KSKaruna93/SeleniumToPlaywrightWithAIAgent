import { MessageBus } from '@agentic-marketplace/message-bus';
import type { AgentMessage } from './types.js';

export abstract class Agent {
  protected bus: MessageBus;
  protected name: string;

  constructor(name: string, bus: MessageBus) {
    this.name = name;
    this.bus = bus;
  }

  async start(): Promise<void> {
    const subject = `agent.${this.name}`;
    
    this.bus.subscribe(subject, async (msg: AgentMessage) => {
      try {
        // console.log(`[${this.name}] Received message:`, { 
        //   from: msg.from, 
        //   task: msg.task,
        //   requestId: msg.requestId 
        // });
        
        const result = await this.handle(msg);
        
        // Send response back using the requestId
        if (msg.requestId) {
        //   console.log(`[${this.name}] Sending response to: response.${msg.requestId}`);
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
    
    // console.log(`✓ ${this.name} started (listening on: ${subject})`);
  }

  protected async sendMessage(to: string, payload: any): Promise<any> {
    const requestId = `${this.name}-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const responseSubject = `response.${requestId}`;
    
    // console.log(`[${this.name} → ${to}] Sending message`, { 
    //   task: payload.task, 
    //   requestId,
    //   responseSubject
    // });
    
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        console.error(`[${this.name}] TIMEOUT waiting for response on: ${responseSubject}`);
        reject(new Error(`Request timeout waiting for ${to}`));
      }, 15000);
      
      // Subscribe to response BEFORE publishing
    //   console.log(`[${this.name}] Subscribing to: ${responseSubject}`);
      const responseSub = this.bus.subscribe(responseSubject, (response) => {
    //     console.log(`[${this.name}] Received response on: ${responseSubject}`, response);
        clearTimeout(timeout);
        responseSub.unsubscribe();
        
        if (response.success) {
          resolve(response.data);
        } else {
          reject(new Error(response.error));
        }
      });
      
      // Small delay to ensure subscription is established
      setTimeout(() => {
        // Now publish the request
    //     console.log(`[${this.name}] Publishing to: agent.${to}`);
        this.bus.publish(`agent.${to}`, {
          from: this.name,
          to,
          task: payload.task,
          payload,
          requestId
        }).catch(reject);
      }, 100);
    });
  }

  abstract handle(message: AgentMessage): Promise<any>;
}
