import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { MCPServer } from '@agentic-marketplace/sdk';
import { TokenTracker } from './token-tracker.js';
import type { RateLimitConfig, TokenUsage } from './types.js';

// Load .env file from project root
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envPath = join(__dirname, '../../../../.env');
config({ path: envPath });

const server = new MCPServer('rate-limiter');

// Initialize token tracker with optional configuration from environment
const tracker = new TokenTracker({
  tokenLimit: process.env.RATE_LIMITER_TOKEN_LIMIT 
    ? parseInt(process.env.RATE_LIMITER_TOKEN_LIMIT, 10) 
    : undefined,
  resetPeriod: process.env.RATE_LIMITER_RESET_PERIOD_MS
    ? parseInt(process.env.RATE_LIMITER_RESET_PERIOD_MS, 10)
    : 24 * 60 * 60 * 1000, // Default: 24 hours
  requestsPerMinute: process.env.RATE_LIMITER_REQUESTS_PER_MINUTE
    ? parseInt(process.env.RATE_LIMITER_REQUESTS_PER_MINUTE, 10)
    : undefined,
});

// Tool: Record token usage (call this after each LLM request)
server.tool('record_usage', async ({ 
  promptTokens, 
  completionTokens 
}: { 
  promptTokens: number; 
  completionTokens: number;
}) => {
  const usage = tracker.recordUsage({ promptTokens, completionTokens });
  const balance = tracker.getBalance();
  
  return {
    success: true,
    currentRequest: usage,
    balance: {
      totalUsed: balance.totalUsed,
      limit: balance.limit,
      remaining: balance.remaining,
      resetAt: balance.resetAt,
      requestCount: balance.requestCount,
    },
  };
});

// Tool: Get current token balance and usage
server.tool('get_balance', async () => {
  const balance = tracker.getBalance();
  return {
    currentRequest: balance.currentRequest,
    totalUsed: balance.totalUsed,
    limit: balance.limit,
    remaining: balance.remaining,
    resetAt: balance.resetAt,
    requestCount: balance.requestCount,
  };
});

// Tool: Check if a request would exceed limits
server.tool('check_limit', async ({ 
  estimatedTokens 
}: { 
  estimatedTokens?: number;
}) => {
  const balance = tracker.getBalance();
  const wouldExceedTokenLimit = estimatedTokens 
    ? tracker.wouldExceedLimit(estimatedTokens)
    : false;
  const wouldExceedRequestRate = tracker.wouldExceedRequestRate();

  return {
    canProceed: !wouldExceedTokenLimit && !wouldExceedRequestRate,
    wouldExceedTokenLimit,
    wouldExceedRequestRate,
    balance: {
      totalUsed: balance.totalUsed,
      limit: balance.limit,
      remaining: balance.remaining,
      requestCount: balance.requestCount,
    },
  };
});

// Tool: Get usage statistics for a time period
server.tool('get_usage_stats', async ({ 
  startTime, 
  endTime 
}: { 
  startTime?: string; // ISO date string
  endTime?: string;   // ISO date string
}) => {
  const start = startTime ? new Date(startTime) : undefined;
  const end = endTime ? new Date(endTime) : undefined;
  
  return tracker.getUsageStats(start, end);
});

// Tool: Reset usage tracking (start new period)
server.tool('reset', async () => {
  tracker.reset();
  return {
    success: true,
    message: 'Usage tracking has been reset',
    balance: tracker.getBalance(),
  };
});

// Tool: Update rate limit configuration
server.tool('update_config', async ({ 
  config: newConfig 
}: { 
  config: Partial<RateLimitConfig>;
}) => {
  tracker.updateConfig(newConfig);
  return {
    success: true,
    config: tracker.getConfig(),
    balance: tracker.getBalance(),
  };
});

// Tool: Get current configuration
server.tool('get_config', async () => {
  return tracker.getConfig();
});

server.start().catch(console.error);

