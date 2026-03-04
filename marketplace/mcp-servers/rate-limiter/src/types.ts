export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  timestamp: Date;
}

export interface TokenBalance {
  currentRequest?: TokenUsage;
  totalUsed: number;
  limit?: number;
  remaining?: number;
  resetAt?: Date;
  requestCount: number;
}

export interface RateLimitConfig {
  tokenLimit?: number;
  resetPeriod?: number; // in milliseconds
  requestsPerMinute?: number;
}

