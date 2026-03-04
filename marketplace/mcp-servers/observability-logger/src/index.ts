import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { MCPServer } from '@agentic-marketplace/sdk';
import { EventLogger } from './event-logger.js';
import type { Event, EventQuery, EventStatus } from './types.js';

// Load .env file from project root
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const envPath = join(__dirname, '../../../../.env');
config({ path: envPath });

const server = new MCPServer('observability-logger');

// Initialize event logger with optional configuration from environment
const maxEvents = process.env.OBSERVABILITY_MAX_EVENTS
  ? parseInt(process.env.OBSERVABILITY_MAX_EVENTS, 10)
  : 1000;

const logger = new EventLogger(maxEvents);

// Tool: Record an event
server.tool('record_event', async ({
  agent,
  action,
  status,
  duration,
  metadata,
  error,
}: {
  agent?: string;
  action: string;
  status: EventStatus;
  duration?: number;
  metadata?: Record<string, any>;
  error?: string;
}) => {
  const event = logger.recordEvent({
    agent,
    action,
    status,
    duration,
    metadata,
    error,
  });

  return {
    success: true,
    event: {
      id: event.id,
      timestamp: event.timestamp.toISOString(),
      agent: event.agent,
      action: event.action,
      status: event.status,
      duration: event.duration,
      metadata: event.metadata,
      error: event.error,
    },
  };
});

// Tool: Query events
server.tool('query_events', async ({
  agent,
  status,
  startTime,
  endTime,
  limit,
}: {
  agent?: string;
  status?: EventStatus;
  startTime?: string; // ISO date string
  endTime?: string;   // ISO date string
  limit?: number;
}) => {
  const query: EventQuery = {
    agent,
    status,
    limit,
  };

  if (startTime) {
    query.startTime = new Date(startTime);
  }

  if (endTime) {
    query.endTime = new Date(endTime);
  }

  const events = logger.queryEvents(query);

  return {
    count: events.length,
    events: events.map(e => ({
      id: e.id,
      timestamp: e.timestamp.toISOString(),
      agent: e.agent,
      action: e.action,
      status: e.status,
      duration: e.duration,
      metadata: e.metadata,
      error: e.error,
    })),
  };
});

// Tool: Get recent events
server.tool('get_recent_events', async ({
  limit = 50,
}: {
  limit?: number;
}) => {
  const events = logger.getRecentEvents(limit);

  return {
    count: events.length,
    events: events.map(e => ({
      id: e.id,
      timestamp: e.timestamp.toISOString(),
      agent: e.agent,
      action: e.action,
      status: e.status,
      duration: e.duration,
      metadata: e.metadata,
      error: e.error,
    })),
  };
});

// Tool: Get events for a specific agent
server.tool('get_agent_events', async ({
  agent,
  limit,
}: {
  agent: string;
  limit?: number;
}) => {
  const events = logger.getAgentEvents(agent, limit);

  return {
    agent,
    count: events.length,
    events: events.map(e => ({
      id: e.id,
      timestamp: e.timestamp.toISOString(),
      action: e.action,
      status: e.status,
      duration: e.duration,
      metadata: e.metadata,
      error: e.error,
    })),
  };
});

// Tool: Get event statistics
server.tool('get_stats', async ({
  startTime,
  endTime,
}: {
  startTime?: string; // ISO date string
  endTime?: string;   // ISO date string
} = {}) => {
  const timeRange = startTime && endTime
    ? {
        startTime: new Date(startTime),
        endTime: new Date(endTime),
      }
    : undefined;

  const stats = logger.getStats(timeRange);

  return {
    totalEvents: stats.totalEvents,
    eventsByStatus: stats.eventsByStatus,
    eventsByAgent: stats.eventsByAgent,
    averageDuration: stats.averageDuration,
  };
});

// Tool: Clear events
server.tool('clear_events', async () => {
  logger.clear();
  return {
    success: true,
    message: 'All events cleared',
  };
});

// Tool: Clear old events
server.tool('clear_old_events', async ({
  olderThan,
}: {
  olderThan: string; // ISO date string
}) => {
  const cutoff = new Date(olderThan);
  logger.clearOld(cutoff);
  return {
    success: true,
    message: `Events older than ${cutoff.toISOString()} cleared`,
  };
});

server.start().catch(console.error);

