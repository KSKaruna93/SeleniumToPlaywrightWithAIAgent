# ai-marketplace

# Performance Agent PoC - Architecture Documentation

## Executive Summary

This document outlines the architecture of a proof-of-concept (PoC) multi-agent system designed to demonstrate:
1. **Agent-to-Agent (A2A) Communication** - Intelligent agents coordinating via message bus
2. **Model Context Protocol (MCP) Integration** - Agents using deterministic tools
3. **Agent Registry & Discovery** - Plug-and-play agent ecosystem
4. **Decoupled Architecture** - Message-based communication for scalability

---

## Table of Contents

1. [Core Concepts](#core-concepts)
2. [Architecture Overview](#architecture-overview)
3. [Component Details](#component-details)
4. [Design Decisions](#design-decisions)
5. [Message Flow Examples](#message-flow-examples)
6. [Future Roadmap](#future-roadmap)

---

## Core Concepts

### 1. Agent-to-Agent (A2A) Communication

**Definition**: Asynchronous, message-based communication between intelligent agents that can reason, plan, and make decisions.

**Characteristics**:
- **Non-deterministic**: Agents use LLMs to reason about tasks
- **Stateful**: Agents maintain context and memory
- **Multi-step**: Can orchestrate complex workflows
- **Intelligent**: Can decide which tools to use and how to interpret results

**When to Use A2A**:
- Complex workflows requiring reasoning
- Tasks that need multiple steps or tool calls
- Delegation to specialized agents
- Scenarios requiring decision-making

**Example**:
```typescript
// Coordinator delegates to Bundle Agent
await sendMessage('bundle-agent', {
  task: 'optimize',
  path: './bundle.js'
});
// Bundle Agent decides: Should I analyze? What level of detail?
// Uses LLM to reason, then calls appropriate MCPs
```

### 2. Model Context Protocol (MCP)

**Definition**: Standardized protocol (by Anthropic) for exposing deterministic tools/functions that agents can call.

**Characteristics**:
- **Deterministic**: Same input → same output
- **Stateless**: No memory between calls
- **Synchronous**: Request → Response pattern
- **Function-like**: Pure operations (read file, query DB, call API)

**When to Use MCP**:
- Deterministic operations (file analysis, API calls, database queries)
- When you need a "tool" not an "agent"
- Stateless, repeatable operations
- When behavior doesn't require reasoning

**Example**:
```typescript
// Agent calls MCP tool
const result = await mcpClient.callTool({
  name: 'analyze_bundle',
  arguments: { path: './bundle.js' }
});
// Always returns structured analysis data
```

### 3. Key Distinction: MCP vs A2A

| Aspect | MCP (Tools) | A2A (Agents) |
|--------|-------------|--------------|
| **Intelligence** | None (pure function) | High (LLM-powered reasoning) |
| **State** | Stateless | Stateful (memory, context) |
| **Determinism** | Deterministic | Non-deterministic |
| **Complexity** | Simple operations | Complex workflows |
| **Protocol** | stdio (JSON-RPC) | Message bus (NATS) |
| **Example** | File analyzer, API client | Workflow coordinator, specialist agent |

**Mental Model**:
- **MCP** = Your programming language's standard library functions
- **A2A** = Your microservices talking to each other

---

## Architecture Overview

### High-Level Structure

```
┌─────────────────────────────────────────────────────────────┐
│                        Application Layer                     │
│                     (perf-optimizer app)                     │
└────────────────┬────────────────────────────────────────────┘
                 │
                 ↓
┌─────────────────────────────────────────────────────────────┐
│                      Agent Registry                          │
│              (Discovery & Capability Management)             │
└────────────────┬────────────────────────────────────────────┘
                 │
                 ↓
┌─────────────────────────────────────────────────────────────┐
│                       Message Bus (NATS)                     │
│                   (A2A Communication Layer)                  │
└───┬──────────────────────────────────────────────────────┬──┘
    │                                                        │
    ↓                                                        ↓
┌──────────────────────┐                        ┌──────────────────────┐
│  Coordinator Agent   │←──────────────────────→│    Bundle Agent      │
│  (Orchestrator)      │         A2A            │   (Specialist)       │
└──────────────────────┘                        └──────────┬───────────┘
                                                            │
                                                            │ MCP
                                                            ↓
                                                ┌──────────────────────┐
                                                │  Bundle Analyzer     │
                                                │   (MCP Server)       │
                                                └──────────────────────┘
```

### Directory Structure

```
perf-agent-poc/
│
├── platform/                    # Core infrastructure
│   ├── sdk/                    # Base classes for agents & MCP servers
│   ├── message-bus/            # NATS wrapper for A2A communication
│   └── registry/               # Agent discovery & capability management
│
├── marketplace/                # Ecosystem of agents & tools
│   ├── mcp-servers/           # MCP tools (deterministic)
│   │   └── bundle-analyzer/   # Example: Bundle analysis tool
│   └── agents/                # Intelligent agents (A2A)
│       ├── bundle-agent/      # Specialist: Bundle optimization
│       └── coordinator-agent/ # Orchestrator: Workflow management
│
├── app/                       # Applications composing agents
│   └── perf-optimizer/       # Demo app: Bundle optimization
│
└── examples/                  # Test data
    └── test-bundle.js
```

---

## Component Details

### 1. Platform Layer

#### 1.1 SDK (`platform/sdk`)

**Purpose**: Provides base classes and interfaces for building agents and MCP servers.

**Key Components**:

**`Agent` Base Class**:
```typescript
abstract class Agent {
  // Agent metadata
  protected name: string;
  protected version: string;
  
  // Lifecycle
  async start(): Promise<void>;
  async stop(): Promise<void>;
  
  // A2A Communication
  protected async sendMessage(to: string, payload: any): Promise<any>;
  
  // Registry Integration
  abstract getCapabilities(): AgentCapability[];
  abstract getMCPServers(): string[];
  abstract getDescription(): string;
  
  // Task Handling
  abstract handle(message: AgentMessage): Promise<any>;
}
```

**Responsibilities**:
- Register with Agent Registry on startup
- Send heartbeats to maintain "online" status
- Handle incoming A2A messages
- Provide standard interface for all agents

**`MCPServer` Base Class**:
```typescript
class MCPServer {
  constructor(name: string);
  
  // Register tools
  tool(name: string, handler: ToolHandler): void;
  
  // Start server (stdio transport)
  async start(): Promise<void>;
}
```

**Responsibilities**:
- Implement MCP protocol (JSON-RPC over stdio)
- Register tools agents can call
- Handle tool invocations

#### 1.2 Message Bus (`platform/message-bus`)

**Purpose**: Abstraction over NATS for pub/sub and request/response patterns.

**Key Methods**:
```typescript
class MessageBus {
  async connect(url?: string): Promise<void>;
  async publish(subject: string, data: any): Promise<void>;
  subscribe(subject: string, handler: Function): Subscription;
  async request(subject: string, data: any): Promise<any>;
  async close(): Promise<void>;
}
```

**Communication Patterns**:

1. **Pub/Sub** (Fire and forget):
   ```typescript
   await bus.publish('events.agent-started', { name: 'bundle-agent' });
   ```

2. **Request/Response** (Wait for reply):
   ```typescript
   const result = await bus.request('agent.bundle-agent', { task: 'analyze' });
   ```

3. **Subscribe** (Listen for messages):
   ```typescript
   bus.subscribe('agent.coordinator', async (msg) => {
     // Handle message
   });
   ```

**Why NATS?**
- **Fast**: In-memory message routing
- **Scalable**: Supports clustering
- **Simple**: Easy pub/sub + request/response
- **Decoupled**: Agents don't need to know about each other's locations

#### 1.3 Agent Registry (`platform/registry`)

**Purpose**: Central service for agent discovery, capability management, and health monitoring.

**Key Features**:

1. **Agent Registration**:
   ```typescript
   // Agents auto-register on startup
   await bus.publish('registry.register', {
     name: 'bundle-agent',
     version: '1.0.0',
     capabilities: [
       { name: 'bundle-analysis', description: '...' }
     ],
     mcpServers: ['bundle-analyzer']
   });
   ```

2. **Discovery by Capability**:
   ```typescript
   // Find agents that can do bundle analysis
   const agents = registry.discover({ capability: 'bundle-analysis' });
   ```

3. **Health Monitoring**:
   - Agents send heartbeats every 3 seconds
   - Registry marks agents offline after 10 seconds of no heartbeat
   - Enables fault tolerance and load balancing

4. **Metadata Storage**:
   ```typescript
   interface AgentMetadata {
     name: string;
     version: string;
     capabilities: AgentCapability[];
     mcpServers: string[];
     status: 'online' | 'offline' | 'error';
     lastHeartbeat: Date;
   }
   ```

**Why Registry?**
- **Discoverability**: Clients don't hardcode agent names
- **Plug-and-play**: Drop new agents into ecosystem
- **Health monitoring**: Know which agents are available
- **Capability-based routing**: Find the right agent for the job

---

### 2. Marketplace Layer

#### 2.1 MCP Servers (`marketplace/mcp-servers`)

**Bundle Analyzer** (`bundle-analyzer`):

**Type**: MCP Server (Tool)

**Capabilities**:
- Analyzes JavaScript bundle files
- Returns structured data (size, lines, recommendations)

**Tools Exposed**:
```typescript
{
  name: 'analyze_bundle',
  inputSchema: {
    path: string  // File path to analyze
  },
  output: {
    success: boolean,
    size: string,
    lines: number,
    recommendations: string[],
    metrics: object
  }
}
```

**Why MCP?**
- Pure function: same input → same output
- No reasoning required
- Stateless operation
- Can be used by any agent

**Example Usage**:
```typescript
const result = await mcpClient.callTool({
  name: 'analyze_bundle',
  arguments: { path: './bundle.js' }
});
```

#### 2.2 Agents (`marketplace/agents`)

**Bundle Agent** (`bundle-agent`):

**Type**: Specialist Agent (A2A)

**Role**: Domain expert in bundle optimization

**Capabilities**:
```typescript
{
  name: 'bundle-analysis',
  description: 'Analyze JavaScript bundles for optimization opportunities'
}
```

**MCP Dependencies**: `['bundle-analyzer']`

**Responsibilities**:
- Connect to bundle-analyzer MCP on startup
- Handle `analyze` tasks
- Call MCP tools to gather data
- *Future*: Use LLM to interpret results and generate recommendations

**Task Flow**:
```
1. Receive A2A message: { task: 'analyze', path: '...' }
2. Call bundle-analyzer MCP: analyze_bundle(path)
3. Get raw analysis data
4. [Future] Call LLM: "interpret this data and suggest optimizations"
5. Return intelligent summary
```

**Coordinator Agent** (`coordinator-agent`):

**Type**: Orchestrator Agent (A2A)

**Role**: Workflow management and multi-agent coordination

**Capabilities**:
```typescript
{
  name: 'bundle-optimization',
  description: 'Coordinate bundle optimization workflows'
},
{
  name: 'workflow-orchestration',
  description: 'Orchestrate complex multi-agent workflows'
}
```

**Responsibilities**:
- Receive high-level tasks (e.g., "optimize this bundle")
- Decide which agents to involve
- Coordinate multi-step workflows
- Aggregate results from multiple agents
- *Future*: Use LLM to plan optimal workflow

**Task Flow**:
```
1. Receive A2A message: { task: 'optimize', path: '...' }
2. [Future] Call LLM: "what steps are needed to optimize?"
3. LLM responds: ["analyze bundle", "check dependencies", "suggest minification"]
4. Delegate to bundle-agent via A2A: { task: 'analyze' }
5. [Future] Delegate to dependency-agent: { task: 'audit' }
6. Aggregate results
7. [Future] Call LLM: "summarize findings"
8. Return comprehensive report
```

---

### 3. Application Layer

**Performance Optimizer** (`app/perf-optimizer`):

**Purpose**: Demonstrates the agent ecosystem in action.

**Flow**:
```typescript
1. Start NATS message bus
2. Start Agent Registry
3. Start agents (they auto-register)
4. Discover agents by capability: 'bundle-optimization'
5. Send task to discovered agent
6. Display results
```

**Key Feature**: The app **doesn't know** specific agent names. It discovers agents dynamically:

```typescript
// ❌ Old way (hardcoded):
const result = await bus.request('agent.coordinator-agent', {...});

// ✅ New way (discovery):
const agents = registry.discover({ capability: 'bundle-optimization' });
const result = await bus.request(`agent.${agents[0].name}`, {...});
```

---

## Design Decisions

### 1. Why Separate MCP and A2A?

**Decision**: Use MCP for tools, A2A for agents.

**Rationale**:
- **Clear separation of concerns**: Tools do, agents think
- **Reusability**: MCP tools can be used by any agent
- **Standardization**: MCP is an industry standard (Anthropic)
- **Scalability**: Can distribute MCP servers separately from agents
- **LLM integration**: Agents have context to call LLMs, MCP servers don't

**Alternative Considered**: Make everything an agent.
- **Rejected**: Too much overhead for simple operations
- **Rejected**: Harder to share tools across agents

### 2. Why NATS for Message Bus?

**Decision**: Use NATS for A2A communication.

**Rationale**:
- **Performance**: In-memory routing, microsecond latency
- **Simplicity**: Easy pub/sub + request/response patterns
- **Decoupling**: Agents don't need direct references to each other
- **Scalability**: Built-in clustering and distribution
- **Maturity**: Battle-tested in production systems

**Alternatives Considered**:
- **RabbitMQ**: More features, but heavier and more complex
- **Kafka**: Better for event streams, overkill for A2A
- **Direct HTTP**: Tight coupling, harder to scale

### 3. Why Agent Registry?

**Decision**: Central registry for discovery and health monitoring.

**Rationale**:
- **Discoverability**: Enable plug-and-play agents
- **Capability-based routing**: Find agents by what they can do
- **Health monitoring**: Know which agents are available
- **Versioning**: Support multiple versions of same agent
- **Marketplace vision**: Foundation for agent marketplace

**Alternative Considered**: Hardcode agent names.
- **Rejected**: Not scalable, not plug-and-play

### 4. Why Workspace Monorepo (pnpm + Turbo)?

**Decision**: Use pnpm workspace with Turborepo.

**Rationale**:
- **Shared dependencies**: Platform packages used by multiple agents
- **Atomic builds**: Change SDK → rebuild all dependent agents
- **Fast builds**: Turbo caching speeds up development
- **Type safety**: TypeScript references across packages
- **Clear boundaries**: Each package has clear responsibilities

**Alternative Considered**: Separate repositories.
- **Rejected**: Hard to coordinate changes across repos in PoC phase

### 5. Message Flow Design

**Decision**: Request/Response with unique IDs for A2A.

**Pattern**:
```typescript
1. Agent A creates requestId: 'agent-a-123456'
2. Agent A subscribes to: 'response.agent-a-123456'
3. Agent A publishes to: 'agent.agent-b' with { requestId: 'agent-a-123456' }
4. Agent B processes message
5. Agent B publishes to: 'response.agent-a-123456' with result
6. Agent A receives response and resolves promise
```

**Rationale**:
- **Async/await friendly**: Can use promises in TypeScript
- **No blocking**: Non-blocking message handling
- **Timeout support**: Can reject after timeout
- **Correlation**: requestId links request to response

**Alternative Considered**: Direct NATS request/response.
- **Issue**: Less control over timeouts and error handling

---

## Message Flow Examples

### Example 1: Simple Bundle Analysis

**Scenario**: Client wants to analyze a bundle.

```
┌─────────┐
│ Client  │
└────┬────┘
     │ 1. Discover agents: capability='bundle-analysis'
     ↓
┌──────────────┐
│   Registry   │ → Returns: [bundle-agent]
└──────────────┘
     │
     │ 2. Send message: agent.bundle-agent
     ↓                  { task: 'analyze', path: '...' }
┌──────────────┐
│ Bundle Agent │
└──────┬───────┘
       │ 3. Call MCP: analyze_bundle(path)
       ↓
┌──────────────────┐
│ Bundle Analyzer  │ → Returns: { size: '45KB', recommendations: [...] }
│   (MCP Server)   │
└──────────────────┘
       │
       │ 4. Return result
       ↓
┌──────────────┐
│ Bundle Agent │ → Publishes: response.client-123 { success: true, data: {...} }
└──────────────┘
       │
       ↓
┌─────────┐
│ Client  │ → Receives response
└─────────┘
```

**Message Sequence**:
```
t0: Client  → Registry: { query: { capability: 'bundle-analysis' } }
t1: Registry → Client: [{ name: 'bundle-agent', ... }]
t2: Client → agent.bundle-agent: { task: 'analyze', requestId: 'client-123', ... }
t3: Bundle Agent → Bundle Analyzer MCP: analyze_bundle({ path: '...' })
t4: Bundle Analyzer → Bundle Agent: { success: true, size: '45KB', ... }
t5: Bundle Agent → response.client-123: { success: true, data: {...} }
t6: Client receives response
```

### Example 2: Complex Workflow with Coordinator

**Scenario**: Client wants comprehensive bundle optimization.

```
┌─────────┐
│ Client  │
└────┬────┘
     │ 1. Discover: capability='bundle-optimization'
     ↓
┌──────────────┐
│   Registry   │ → Returns: [coordinator-agent]
└──────────────┘
     │
     │ 2. Send: agent.coordinator-agent { task: 'optimize' }
     ↓
┌────────────────────┐
│ Coordinator Agent  │
└────────┬───────────┘
         │ 3. [Future: Call LLM: "plan optimization steps"]
         │ 4. Delegate: agent.bundle-agent { task: 'analyze' }
         ↓
    ┌──────────────┐
    │ Bundle Agent │
    └──────┬───────┘
           │ 5. Call MCP: analyze_bundle
           ↓
    ┌──────────────────┐
    │ Bundle Analyzer  │
    └──────────────────┘
           │
           │ 6. Return to Coordinator
           ↓
    ┌────────────────────┐
    │ Coordinator Agent  │
    └────────┬───────────┘
             │ 7. [Future: Delegate to other agents]
             │ 8. Aggregate results
             │ 9. [Future: Call LLM: "summarize findings"]
             │ 10. Return comprehensive report
             ↓
    ┌─────────┐
    │ Client  │
    └─────────┘
```

---

## Future Roadmap

### Phase 1: LLM Integration (Next Step)

**Goal**: Add intelligence to agents.

**Components**:
1. **LLM Gateway MCP Server**:
   ```typescript
   marketplace/mcp-servers/llm-gateway/
   Tools:
   - chat(messages): Standard chat completion
   - reason(prompt): Step-by-step reasoning
   - plan(goal): Multi-step plan generation
   ```

2. **Update Agents to Use LLM**:
   ```typescript
   // Bundle Agent
   async analyzeBundle(path: string) {
     // 1. Call MCP to get raw data
     const rawData = await this.callMCP('bundle-analyzer', 'analyze', { path });
     
     // 2. Call LLM to interpret
     const interpretation = await this.callMCP('llm-gateway', 'reason', {
       prompt: `Given this bundle analysis: ${JSON.stringify(rawData)}, 
                what are the top 3 optimization opportunities?`
     });
     
     return interpretation;
   }
   ```

3. **Coordinator Uses LLM for Planning**:
   ```typescript
   async optimizeBundle(path: string) {
     // 1. Call LLM to plan
     const plan = await this.callMCP('llm-gateway', 'plan', {
       goal: 'Optimize JavaScript bundle for production'
     });
     
     // 2. Execute plan steps
     for (const step of plan.steps) {
       if (step.agent === 'bundle-agent') {
         await this.sendMessage('bundle-agent', { task: step.task });
       }
     }
   }
   ```

### Phase 2: Enhanced Registry

**Goal**: More sophisticated discovery and versioning.

**Features**:
1. **Semantic Versioning**: Support multiple versions of same agent
2. **Load Balancing**: Distribute work across multiple instances
3. **Circuit Breaker**: Stop sending to unhealthy agents
4. **A/B Testing**: Route % of traffic to new agent versions

### Phase 3: Observability

**Goal**: Monitor and debug agent interactions.

**Components**:
1. **Tracing**: Distributed tracing for message flows
2. **Metrics**: Request rates, latencies, error rates per agent
3. **Logging**: Structured logs with correlation IDs
4. **Dashboard**: Visual representation of agent ecosystem

### Phase 4: Security

**Goal**: Secure agent communication and tool access.

**Features**:
1. **Authentication**: Agents verify identity
2. **Authorization**: Role-based access to MCPs
3. **Encryption**: TLS for message bus
4. **Audit Logging**: Track all agent actions

### Phase 5: Marketplace

**Goal**: Public marketplace for agents and MCP servers.

**Features**:
1. **Discovery UI**: Browse available agents/MCPs
2. **Rating System**: Community ratings and reviews
3. **Dependency Management**: Auto-install required MCPs
4. **Sandboxing**: Isolate untrusted agents

---

## Conclusion

This architecture demonstrates:

1. **Clear Separation**: MCP (tools) vs A2A (agents)
2. **Decoupling**: Message bus enables independent scaling
3. **Discoverability**: Registry enables plug-and-play agents
4. **Extensibility**: Easy to add new agents and MCPs
5. **Foundation**: Ready for LLM integration and marketplace

**Next Steps**:
1. Add LLM Gateway MCP
2. Integrate LLM into agents for reasoning
3. Build more specialized agents (dependency-agent, minification-agent)
4. Add observability and monitoring

The PoC proves the architecture works. Now we can build a full agent marketplace on this foundation.