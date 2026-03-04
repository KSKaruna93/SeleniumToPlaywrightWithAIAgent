import type { Event, EventQuery, EventStats } from './types.js';

export class EventLogger {
  private events: Event[] = [];
  private maxEvents: number;

  constructor(maxEvents: number = 1000) {
    this.maxEvents = maxEvents;
  }

  /**
   * Record an event
   */
  recordEvent(event: Omit<Event, 'id' | 'timestamp'>): Event {
    const fullEvent: Event = {
      ...event,
      id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      timestamp: new Date(),
    };

    this.events.push(fullEvent);

    // Keep only the most recent events
    if (this.events.length > this.maxEvents) {
      this.events = this.events.slice(-this.maxEvents);
    }

    return fullEvent;
  }

  /**
   * Query events based on criteria
   */
  queryEvents(query: EventQuery = {}): Event[] {
    let results = [...this.events];

    if (query.agent) {
      results = results.filter(e => e.agent === query.agent);
    }

    if (query.status) {
      results = results.filter(e => e.status === query.status);
    }

    if (query.startTime) {
      results = results.filter(e => e.timestamp >= query.startTime!);
    }

    if (query.endTime) {
      results = results.filter(e => e.timestamp <= query.endTime!);
    }

    // Sort by timestamp (newest first)
    results.sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());

    // Apply limit
    if (query.limit) {
      results = results.slice(0, query.limit);
    }

    return results;
  }

  /**
   * Get recent events
   */
  getRecentEvents(limit: number = 50): Event[] {
    return this.queryEvents({ limit });
  }

  /**
   * Get events for a specific agent
   */
  getAgentEvents(agent: string, limit?: number): Event[] {
    return this.queryEvents({ agent, limit });
  }

  /**
   * Get statistics about events
   */
  getStats(timeRange?: { startTime: Date; endTime: Date }): EventStats {
    let events = this.events;

    if (timeRange) {
      events = events.filter(
        e => e.timestamp >= timeRange.startTime && e.timestamp <= timeRange.endTime
      );
    }

    const stats: EventStats = {
      totalEvents: events.length,
      eventsByStatus: {
        running: 0,
        success: 0,
        error: 0,
        info: 0,
      },
      eventsByAgent: {},
    };

    let totalDuration = 0;
    let durationCount = 0;

    for (const event of events) {
      // Count by status
      stats.eventsByStatus[event.status]++;

      // Count by agent
      if (event.agent) {
        stats.eventsByAgent[event.agent] = (stats.eventsByAgent[event.agent] || 0) + 1;
      }

      // Calculate average duration
      if (event.duration !== undefined) {
        totalDuration += event.duration;
        durationCount++;
      }
    }

    if (durationCount > 0) {
      stats.averageDuration = totalDuration / durationCount;
    }

    return stats;
  }

  /**
   * Clear events
   */
  clear(): void {
    this.events = [];
  }

  /**
   * Clear old events (older than specified time)
   */
  clearOld(olderThan: Date): void {
    this.events = this.events.filter(e => e.timestamp > olderThan);
  }
}

