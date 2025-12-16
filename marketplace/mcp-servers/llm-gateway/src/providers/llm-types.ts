export interface LLMProvider {
    name: string;
    chat(messages: ChatMessage[]): Promise<ChatResponse>;
    reason(prompt: string): Promise<any>;
    // reason(prompt: string): Promise<ReasoningResponse>;
    // Add more methods as needed
  }
  
  export interface ChatMessage {
    role: 'user' | 'assistant' | 'system';
    content: string;
  }
  
  export interface ChatResponse {
    content: string;
    usage?: {
      promptTokens: number;
      completionTokens: number;
    };
  }