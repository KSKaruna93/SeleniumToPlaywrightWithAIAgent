import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { MCPServer } from '@agentic-marketplace/sdk';
import { OllamaProvider } from './providers/ollama.js';
import { LLMProvider, ChatMessage } from './providers/llm-types.js';

// Load .env file from project root
// When running from dist/index.js, go up 4 levels to reach project root
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envPath = join(__dirname, '../../../../.env');
config({ path: envPath });

const server = new MCPServer('llm-gateway');

// Registry of available providers
const providers = new Map<string, LLMProvider>([
  ['ollama', new OllamaProvider()],
]);

// Configuration (can be set via env vars or config file)
let activeProvider = process.env.LLM_PROVIDER || 'ollama';

// Tool: Chat completion
server.tool('chat', async ({ messages, provider }: { messages: ChatMessage[] | string, provider?: string }) => {
  const llm = providers.get(provider || activeProvider);
  if (!llm) {
    throw new Error(`Provider not found: ${provider || activeProvider}`);
  }
  
  // Parse messages if it's a string (JSON)
  const parsedMessages: ChatMessage[] = typeof messages === 'string' 
    ? JSON.parse(messages) 
    : messages;
  
  return await llm.chat(parsedMessages);
});

// Tool: Reasoning
server.tool('reason', async ({ prompt, provider }: any) => {
  const llm = providers.get(provider || activeProvider);
  if (!llm) {
    throw new Error(`Provider not found: ${provider || activeProvider}`);
  }
  
  return await llm.reason(prompt);
});

// Tool: Switch provider (for dynamic switching)
server.tool('set_provider', async ({ provider }: any) => {
  if (!providers.has(provider)) {
    throw new Error(`Unknown provider: ${provider}`);
  }
  activeProvider = provider;
  return { success: true, activeProvider };
});

// Tool: List available providers
server.tool('list_providers', async () => {
  return {
    providers: Array.from(providers.keys()),
    active: activeProvider
  };
});

server.start();