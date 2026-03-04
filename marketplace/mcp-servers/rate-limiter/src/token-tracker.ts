import type { TokenUsage, TokenBalance, RateLimitConfig } from './types.js';

export class TokenTracker {
  private usageHistory: TokenUsage[] = [];
  private config: RateLimitConfig;
  private resetTime: Date | null = null;
  private requestCount: number = 0;
  private lastRequestTime: Date | null = null;

  constructor(config: RateLimitConfig = {}) {
    this.config = {
      tokenLimit: config.tokenLimit,
      resetPeriod: config.resetPeriod || 24 * 60 * 60 * 1000, // Default: 24 hours
      requestsPerMinute: config.requestsPerMinute,
    };

    if (this.config.resetPeriod) {
      this.resetTime = new Date(Date.now() + this.config.resetPeriod);
    }
  }

  /**
   * Record token usage for a request
   */
  recordUsage(usage: { promptTokens: number; completionTokens: number }): TokenUsage {
    const tokenUsage: TokenUsage = {
      promptTokens: usage.promptTokens,
      completionTokens: usage.completionTokens,
      totalTokens: usage.promptTokens + usage.completionTokens,
      timestamp: new Date(),
    };

    this.usageHistory.push(tokenUsage);
    this.requestCount++;
    this.lastRequestTime = new Date();

    // Clean up old entries if reset period is set
    if (this.config.resetPeriod) {
      const cutoff = new Date(Date.now() - this.config.resetPeriod);
      this.usageHistory = this.usageHistory.filter(u => u.timestamp > cutoff);
    }

    return tokenUsage;
  }

  /**
   * Get current token balance and usage statistics
   */
  getBalance(): TokenBalance {
    const totalUsed = this.usageHistory.reduce((sum, u) => sum + u.totalTokens, 0);
    const currentRequest = this.usageHistory.length > 0 
      ? this.usageHistory[this.usageHistory.length - 1] 
      : undefined;

    const balance: TokenBalance = {
      currentRequest,
      totalUsed,
      requestCount: this.requestCount,
    };

    if (this.config.tokenLimit) {
      balance.limit = this.config.tokenLimit;
      balance.remaining = Math.max(0, this.config.tokenLimit - totalUsed);
    }

    if (this.resetTime) {
      balance.resetAt = this.resetTime;
    }

    return balance;
  }

  /**
   * Check if rate limit would be exceeded
   */
  wouldExceedLimit(additionalTokens: number): boolean {
    if (!this.config.tokenLimit) {
      return false;
    }

    const currentTotal = this.usageHistory.reduce((sum, u) => sum + u.totalTokens, 0);
    return currentTotal + additionalTokens > this.config.tokenLimit;
  }

  /**
   * Check if request rate limit would be exceeded
   */
  wouldExceedRequestRate(): boolean {
    if (!this.config.requestsPerMinute) {
      return false;
    }

    const oneMinuteAgo = new Date(Date.now() - 60 * 1000);
    const recentRequests = this.usageHistory.filter(u => u.timestamp > oneMinuteAgo).length;
    return recentRequests >= this.config.requestsPerMinute;
  }

  /**
   * Get usage statistics for a time period
   */
  getUsageStats(startTime?: Date, endTime?: Date): {
    totalTokens: number;
    promptTokens: number;
    completionTokens: number;
    requestCount: number;
  } {
    let filtered = this.usageHistory;

    if (startTime) {
      filtered = filtered.filter(u => u.timestamp >= startTime);
    }
    if (endTime) {
      filtered = filtered.filter(u => u.timestamp <= endTime);
    }

    return {
      totalTokens: filtered.reduce((sum, u) => sum + u.totalTokens, 0),
      promptTokens: filtered.reduce((sum, u) => sum + u.promptTokens, 0),
      completionTokens: filtered.reduce((sum, u) => sum + u.completionTokens, 0),
      requestCount: filtered.length,
    };
  }

  /**
   * Reset usage tracking (start new period)
   */
  reset(): void {
    this.usageHistory = [];
    this.requestCount = 0;
    if (this.config.resetPeriod) {
      this.resetTime = new Date(Date.now() + this.config.resetPeriod);
    }
  }

  /**
   * Update configuration
   */
  updateConfig(config: Partial<RateLimitConfig>): void {
    this.config = { ...this.config, ...config };
    if (config.resetPeriod) {
      this.resetTime = new Date(Date.now() + config.resetPeriod);
    }
  }

  /**
   * Get configuration
   */
  getConfig(): RateLimitConfig {
    return { ...this.config };
  }
}

