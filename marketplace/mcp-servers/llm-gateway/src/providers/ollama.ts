import OpenAI from 'openai';
import type { LLMProvider, ChatMessage, ChatResponse } from './llm-types.js';

export class OllamaProvider implements LLMProvider {
  name = 'ollama';
  private readonly client: OpenAI;

  constructor() {
    // For Ollama, API key is optional. Use a dummy key if not provided.
    // Ollama typically doesn't require authentication for local instances.
    const apiKey = process.env.API_KEY || process.env.OPENAI_API_KEY || 'ollama';
    const baseURL = process.env.BASE_URL || process.env.OLLAMA_BASE_URL || 'http://localhost:11434/v1';
    
    this.client = new OpenAI({
  apiKey: apiKey,
  baseURL: baseURL,
  timeout: 300_000, // 5 minutes — local models are slow on large files
  maxRetries: 2,
});
  }

  async chat(messages: ChatMessage[]): Promise<ChatResponse> {
  const response = await this.client.chat.completions.create({
    model: 'qwen-3.5-122b-sovereign',
    messages: messages.map(m => ({
      role: m.role, // keep system as system
      content: m.content
    })), 
    max_tokens: 4096, // enough for a full converted spec file
    temperature: 0.1  // near-deterministic for code generation
  });

    const choice = response.choices[0];
    if (!choice?.message) {
      throw new Error('No response from LLM');
    }

    return {
      content: choice.message.content || '',
      usage: response.usage ? {
        promptTokens: response.usage.prompt_tokens,
        completionTokens: response.usage.completion_tokens
      } : undefined
    };
  }

  async reason(prompt: string): Promise<any> {
    return this.chat([
      { 
        role: 'system', 
        content: 'You are an expert reasoning assistant. Think step by step.' 
      },
      { role: 'user', content: prompt }
    ]);
  }
}