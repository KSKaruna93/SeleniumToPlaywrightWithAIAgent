export type EventStatus = 'running' | 'success' | 'error' | 'info';

export interface Event {
  id: string;
  timestamp: Date;
  agent?: string;
  action: string;
  status: EventStatus;
  duration?: number; // milliseconds
  metadata?: Record<string, any>;
  error?: string;
}

export interface EventQuery {
  agent?: string;
  status?: EventStatus;
  startTime?: Date;
  endTime?: Date;
  limit?: number;
}

export interface EventStats {
  totalEvents: number;
  eventsByStatus: Record<EventStatus, number>;
  eventsByAgent: Record<string, number>;
  averageDuration?: number;
}

