# Agentic Marketplace PoC

A modular, extensible platform for building AI-powered applications using agents and MCP (Model Context Protocol) servers. This platform enables developers to create intelligent, multi-agent systems with plug-and-play components.

## 🏗️ Architecture Overview

The platform consists of three main building blocks:

1. **Agents** - Intelligent, stateful components that can reason, plan, and coordinate workflows
2. **MCP Servers** - Stateless, deterministic tools that provide specific capabilities (file analysis, LLM access, etc.)
3. **Message Bus** - NATS-based communication layer enabling agents and applications to communicate asynchronously

### Key Concepts

- **Agent-to-Agent (A2A) Communication**: Agents communicate via the message bus, enabling complex workflows and delegation
- **MCP Integration**: Agents use MCP servers as tools for deterministic operations (file I/O, API calls, LLM requests)
- **Agent Registry**: Automatic discovery and registration of agents with their capabilities
- **Decoupled Architecture**: Message-based communication allows for scalable, distributed systems

## 🚀 Quick Start

### Prerequisites

- Node.js 20+ 
- pnpm 10.24.0+
- NATS server (for message bus)

#### Installing pnpm

If pnpm is not installed, install it globally:

```bash
# Using npm
npm install -g pnpm@10.24.0

# Using Homebrew (macOS)
brew install pnpm

# Using curl (Unix/Linux/macOS)
curl -fsSL https://get.pnpm.io/install.sh | sh -

# Verify installation
pnpm --version
```

#### Installing NATS Server

The NATS server is required for the message bus. You need to install it separately using one of the following methods:

**Option 1: Using npm/pnpm (Recommended)**
```bash
# Install globally using npm
npm install -g nats-server

# Or using pnpm
pnpm add -g nats-server

# Verify installation
nats-server --version
```

**Option 2: Using Homebrew (macOS/Linux)**
```bash
brew install nats-server
```

**Option 3: Using Docker**
```bash
docker run -d --name nats-server -p 4222:4222 -p 8222:8222 nats:latest
```

**Option 4: Direct Download**
- **Windows**: Download from [NATS releases](https://github.com/nats-io/nats-server/releases) and add to PATH
- **macOS/Linux**: Download the appropriate binary from [NATS releases](https://github.com/nats-io/nats-server/releases) and place in your PATH

**Verify NATS is working:**
```bash
# Start NATS server (should run without errors)
nats-server
```

### Installation

```bash
# Install dependencies
pnpm install

# Build all packages
pnpm build
```

### Environment Setup

1. Copy the example environment file:
```bash
cp .env-example .env
```

2. Edit `.env` and add your configuration:
```env
# LLM Gateway Configuration (for Ollama or OpenAI-compatible APIs)
API_KEY=your-api-key-here
BASE_URL=https://adesso-ai-hub.3asabc.de/v1

# Alternative: Use OPENAI_API_KEY if your provider expects that
OPENAI_API_KEY=your-api-key-here

# Optional: Specify which LLM provider to use
LLM_PROVIDER=ollama
```

**Note**: For local Ollama instances, you can use `API_KEY=ollama` and `BASE_URL=https://adesso-ai-hub.3asabc.de/v1` (defaults).

### Running the Performance Optimizer App

The Performance Optimizer is a demo application that showcases the platform capabilities:

```bash
# Terminal 1: Start NATS server
pnpm start:nats

# Terminal 2: Run the app
pnpm start:app [path/to/bundle.js]

# Or use the demo script (starts both)
pnpm demo
```

The app will:
1. Start the message bus and agent registry
2. Launch bundle-agent and coordinator-agent
3. Discover available agents
4. Analyze the specified bundle file
5. Use LLM to provide optimization recommendations

## 📦 Building Blocks

### Message Bus

The **Message Bus** (`@agentic-marketplace/message-bus`) is the communication backbone of the platform. It uses NATS to enable:

- **Pub/Sub messaging**: Agents publish and subscribe to topics
- **Request/Response patterns**: Synchronous communication with timeouts
- **Topic-based routing**: Messages routed by agent name (e.g., `agent.bundle-agent`)

**Usage in Applications**:
```typescript
import { MessageBus } from '@agentic-marketplace/message-bus';

const bus = new MessageBus();
await bus.connect();

// Publish a message
await bus.publish('agent.bundle-agent', {
  from: 'my-app',
  task: 'analyze',
  payload: { path: './bundle.js' }
});

// Subscribe to responses
bus.subscribe('response.my-request-id', (response) => {
  console.log('Received:', response);
});
```

### Agents

**Agents** are intelligent, stateful components that:
- Handle complex tasks requiring reasoning
- Maintain context and memory
- Coordinate workflows across multiple steps
- Use MCP servers as tools

**Existing Agents**:
- `bundle-agent`: Specialized in JavaScript bundle analysis
- `coordinator-agent`: Orchestrates multi-agent workflows

### MCP Servers

**MCP Servers** provide deterministic, stateless tools:
- Pure functions (same input → same output)
- No reasoning or state management
- Exposed via stdio using Model Context Protocol

**Existing MCP Servers**:
- `bundle-analyzer`: Analyzes JavaScript bundles for size and optimization opportunities
- `llm-gateway`: Provides LLM access (chat, reasoning) with multiple provider support

## 🔧 Using LLM Gateway

The `llm-gateway` MCP server provides LLM capabilities to agents and applications.

### Available Tools

1. **`chat`** - Standard chat completion
   ```typescript
   await mcpClient.callTool({
     name: 'chat',
     arguments: {
       messages: JSON.stringify([
         { role: 'system', content: 'You are a helpful assistant.' },
         { role: 'user', content: 'Hello!' }
       ])
     }
   });
   ```

2. **`reason`** - Step-by-step reasoning
   ```typescript
   await mcpClient.callTool({
     name: 'reason',
     arguments: {
       prompt: 'What are the top 3 optimization opportunities?'
     }
   });
   ```

3. **`list_providers`** - List available LLM providers
4. **`set_provider`** - Switch active provider

### Configuration

Set environment variables in `.env`:
- `API_KEY` or Your LLM API key (adesso AI Hub)
- `BASE_URL` or LLM endpoint URL


## 🛠️ Creating Custom Agents

### Step 1: Create Agent Package

```bash
mkdir -p marketplace/agents/my-agent/src
cd marketplace/agents/my-agent
```

### Step 2: Setup Package

Create `package.json`:
```json
{
  "name": "@agentic-marketplace/my-agent",
  "version": "1.0.0",
  "type": "module",
  "main": "./dist/index.js",
  "scripts": {
    "build": "tsc",
    "dev": "tsc --watch"
  },
  "dependencies": {
    "@agentic-marketplace/sdk": "workspace:*"
  },
  "devDependencies": {
    "@types/node": "^20.0.0",
    "typescript": "^5.3.0"
  }
}
```

### Step 3: Implement Agent

Create `src/index.ts`:
```typescript
import { Agent, AgentMessage } from '@agentic-marketplace/sdk';
import type { AgentCapability } from '@agentic-marketplace/registry';

export class MyAgent extends Agent {
  getCapabilities(): AgentCapability[] {
    return [
      {
        name: 'my-capability',
        description: 'What my agent can do',
        inputSchema: {
          type: 'object',
          properties: {
            input: { type: 'string' }
          },
          required: ['input']
        }
      }
    ];
  }

  getMCPServers(): string[] {
    return ['my-mcp-server']; // List MCP servers this agent uses
  }

  getDescription(): string {
    return 'Description of what this agent does';
  }

  async handle(message: AgentMessage): Promise<any> {
    if (message.task === 'my-task') {
      // Handle the task
      return { result: 'success' };
    }
    throw new Error(`Unknown task: ${message.task}`);
  }
}
```

### Step 4: Register in Workspace

Add to root `pnpm-workspace.yaml` if not already included:
```yaml
packages:
  - 'marketplace/agents/*'
```

### Step 5: Use in Application

```typescript
import { MyAgent } from '@agentic-marketplace/my-agent';

const myAgent = new MyAgent('my-agent', bus);
await myAgent.start();
```

## 🔌 Creating Custom MCP Servers

### Step 1: Create MCP Server Package

```bash
mkdir -p marketplace/mcp-servers/my-mcp-server/src
cd marketplace/mcp-servers/my-mcp-server
```

### Step 2: Setup Package

Create `package.json`:
```json
{
  "name": "@agentic-marketplace/my-mcp-server",
  "version": "1.0.0",
  "type": "module",
  "main": "./dist/index.js",
  "scripts": {
    "build": "tsc",
    "dev": "tsc --watch"
  },
  "dependencies": {
    "@agentic-marketplace/sdk": "workspace:*"
  },
  "devDependencies": {
    "@types/node": "^20.0.0",
    "typescript": "^5.3.0"
  }
}
```

### Step 3: Implement MCP Server

Create `src/index.ts`:
```typescript
import { MCPServer } from '@agentic-marketplace/sdk';

const server = new MCPServer('my-mcp-server');

// Define tools
server.tool('my_tool', async ({ input }: { input: string }) => {
  // Your tool logic here
  return {
    result: `Processed: ${input}`
  };
});

server.start();
```

### Step 4: Use in Agent

```typescript
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// In your agent's connectMCP method
const mcpPath = join(__dirname, '../../../mcp-servers/my-mcp-server/dist/index.js');
const transport = new StdioClientTransport({
  command: 'node',
  args: [mcpPath],
});

const client = new Client({ name: 'my-agent-client', version: '1.0.0' }, {});
await client.connect(transport);

// Call tool
const result = await client.callTool({
  name: 'my_tool',
  arguments: { input: 'test' }
});
```

## 🎯 Building Applications

### Example: Creating a New App

1. **Create app directory**:
```bash
mkdir -p app/my-app/src
```

2. **Setup package.json**:
```json
{
  "name": "@agentic-marketplace/my-app",
  "version": "1.0.0",
  "type": "module",
  "main": "./dist/index.js",
  "scripts": {
    "build": "tsc",
    "start": "node dist/index.js"
  },
  "dependencies": {
    "@agentic-marketplace/message-bus": "workspace:*",
    "@agentic-marketplace/registry": "workspace:*",
    "@agentic-marketplace/bundle-agent": "workspace:*"
  }
}
```

3. **Create application**:
```typescript
import { MessageBus } from '@agentic-marketplace/message-bus';
import { AgentRegistry } from '@agentic-marketplace/registry';
import { BundleAgent } from '@agentic-marketplace/bundle-agent';

async function main() {
  const bus = new MessageBus();
  const registry = new AgentRegistry(bus);
  
  await bus.connect();
  await registry.start();
  
  // Start agents
  const bundleAgent = new BundleAgent('bundle-agent', bus);
  await bundleAgent.start();
  
  // Discover agents
  const agents = registry.discover({ capability: 'bundle-analysis' });
  
  // Use agents via message bus
  const requestId = `app-${Date.now()}`;
  bus.subscribe(`response.${requestId}`, (response) => {
    console.log('Result:', response);
  });
  
  bus.publish('agent.bundle-agent', {
    from: 'my-app',
    task: 'analyze',
    payload: { path: './bundle.js' },
    requestId
  });
}

main();
```

### Using Existing Components

You can mix and match existing agents and MCP servers:

```typescript
// Use multiple agents
const bundleAgent = new BundleAgent('bundle-agent', bus);
const coordinatorAgent = new CoordinatorAgent('coordinator-agent', bus);

// Agents automatically discover and use their MCP servers
// bundle-agent uses: bundle-analyzer, llm-gateway
// You can create agents that use any combination
```

## 📁 Project Structure

```
agentic-marketplace-poc/
├── platform/              # Core platform packages
│   ├── sdk/              # Agent and MCP server base classes
│   ├── message-bus/      # NATS-based messaging
│   └── registry/         # Agent discovery and registration
├── marketplace/
│   ├── agents/           # Available agents
│   │   ├── bundle-agent/
│   │   └── coordinator-agent/
│   └── mcp-servers/      # Available MCP servers
│       ├── bundle-analyzer/
│       └── llm-gateway/
├── app/                  # Applications built on the platform
│   └── perf-optimizer/   # Performance optimizer demo app
└── examples/             # Example files and bundles
```

## 🔍 Development

```bash
# Watch mode for development
pnpm dev

# Build specific package
pnpm --filter @agentic-marketplace/my-package build

# Run specific package
pnpm --filter @agentic-marketplace/my-package start
```

## 🔄 Resetting and Testing the Environment

If you need to reset your environment to test changes or troubleshoot issues, follow these steps:

### macOS / Linux

```bash
# 1. Remove node_modules and lock file
rm -rf node_modules pnpm-lock.yaml

# 2. Remove workspace node_modules (optional, for complete reset)
find . -name "node_modules" -type d -prune -exec rm -rf {} \;

# 3. Reinstall all dependencies
pnpm install

# 4. Rebuild all packages
pnpm build

# 5. Verify NATS server is installed
nats-server --version

# 6. Test the setup
pnpm start:nats  # In one terminal
pnpm start:app ../../examples/test-bundle.js  # In another terminal
```

### Windows (PowerShell)

```powershell
# 1. Remove node_modules and lock file
Remove-Item -Recurse -Force node_modules, pnpm-lock.yaml -ErrorAction SilentlyContinue

# 2. Remove workspace node_modules (optional, for complete reset)
Get-ChildItem -Path . -Recurse -Directory -Filter "node_modules" | Remove-Item -Recurse -Force

# 3. Reinstall all dependencies
pnpm install

# 4. Rebuild all packages
pnpm build

# 5. Verify NATS server is installed
nats-server --version

# 6. Test the setup
# Terminal 1:
pnpm start:nats

# Terminal 2:
pnpm start:app ..\..\examples\test-bundle.js
```

### Windows (Command Prompt / CMD)

```cmd
REM 1. Remove node_modules and lock file
rmdir /s /q node_modules
del pnpm-lock.yaml

REM 2. Remove workspace node_modules (optional, for complete reset)
FOR /d /r . %%d IN (node_modules) DO @IF EXIST "%%d" rmdir /s /q "%%d"

REM 3. Reinstall all dependencies
pnpm install

REM 4. Rebuild all packages
pnpm build

REM 5. Verify NATS server is installed
nats-server --version

REM 6. Test the setup
REM Terminal 1:
pnpm start:nats

REM Terminal 2:
pnpm start:app ..\..\examples\test-bundle.js
```

### Quick Verification Steps

After resetting, verify everything works:

1. **Check dependencies**: `pnpm install` should complete without errors
2. **Check build**: `pnpm build` should compile all TypeScript packages
3. **Check NATS**: `nats-server --version` should show the installed version
4. **Test app**: Run `pnpm demo` or start NATS and the app separately

## 📝 Environment Variables

See `.env-example` for all available environment variables. Key variables:

- `API_KEY` / `OPENAI_API_KEY`: LLM API key
- `BASE_URL` / `OLLAMA_BASE_URL`: LLM endpoint URL
- `LLM_PROVIDER`: Active LLM provider (default: `ollama`)

## 🤝 Contributing

When adding new agents or MCP servers:

1. Follow the existing structure in `marketplace/`
2. Implement required abstract methods
3. Add proper TypeScript types
4. Update this README with your component's capabilities
5. Add examples of usage

## 📚 Additional Resources

- See `ARCHITECTURE_OVERVIEW.md` for detailed architecture documentation
- Check existing agents and MCP servers for implementation examples

## 🐛 Troubleshooting

**Issue**: "Tool not found: chat"
- **Solution**: Ensure `llm-gateway` is listed in your agent's `getMCPServers()` method

**Issue**: "OPENAI_API_KEY environment variable is missing"
- **Solution**: Create `.env` file with `API_KEY` or `OPENAI_API_KEY` set

**Issue**: "Connection closed" errors
- **Solution**: Ensure NATS server is running (`pnpm start:nats`)

**Issue**: "'nats-server' is not recognized as an internal or external command"
- **Solution**: NATS server is not installed. Install it using one of the methods in the [Prerequisites](#prerequisites) section:
  - **npm/pnpm**: `npm install -g nats-server` or `pnpm add -g nats-server`
  - **Homebrew (macOS)**: `brew install nats-server`
  - **Docker**: `docker run -d --name nats-server -p 4222:4222 nats:latest`
  - **Direct download**: See [NATS releases](https://github.com/nats-io/nats-server/releases) for your platform
  - After installation, verify with `nats-server --version`

**Issue**: Agents not discovered
- **Solution**: Wait a moment after starting agents for registration, or check agent's `getCapabilities()` implementation
