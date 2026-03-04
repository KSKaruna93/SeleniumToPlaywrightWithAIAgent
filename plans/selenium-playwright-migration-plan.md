# Selenium to Playwright Migration Pipeline - Scaffolding Plan

## Overview

This plan outlines the scaffolding of a complete Selenium to Playwright migration pipeline integrated into the existing agentic marketplace ecosystem. The pipeline consists of 4 specialized agents, 2 new MCP servers, 1 application UI, and proper wiring of shared infrastructure (rate-limiter, llm-gateway, observability-logger).

## Architecture

### Agent Flow

```
┌─────────────────────────────────────────────────────────────────┐
│                    Application UI (Job Manager)                  │
│  - Submit GitHub repo URL                                        │
│  - View live pipeline status                                     │
│  - Review converted files with confidence report                 │
│  - Download final Playwright output                              │
└────────────────────────┬────────────────────────────────────────┘
                         │
                         ↓
┌─────────────────────────────────────────────────────────────────┐
│                      Message Bus (NATS)                          │
└───┬──────────────────────────────────────────────────────────┬──┘
    │                                                            │
    ↓                                                            ↓
┌──────────────────────────────────┐    ┌──────────────────────────────────┐
│ selenium-migration-orchestrator  │    │ selenium-repo-scanner            │
│ (Pipeline Coordinator)           │←──→│ (GitHub Repo Analysis)           │
│ - State machine                  │    │ - Clone repo (github-mcp)        │
│ - Sequencing                     │    │ - Extract test structure         │
│ - Human escalation               │    │ - Generate migration manifest    │
└──────────────────────────────────┘    └──────────────────────────────────┘
    │                                            │
    │                                            ↓
    │                                   ┌──────────────────────────────────┐
    │                                   │ selenium-playwright-converter    │
    │                                   │ (Code Generation)                │
    │                                   │ - Consume migration manifest     │
    │                                   │ - Generate Playwright TypeScript │
    │                                   │ - Use playwright-docs-mcp        │
    │                                   └──────────────────────────────────┘
    │                                            │
    │                                            ↓
    │                                   ┌──────────────────────────────────┐
    │                                   │ selenium-output-validator        │
    │                                   │ (Quality Assurance)              │
    │                                   │ - Review converted files         │
    │                                   │ - Flag low-confidence items      │
    │                                   │ - Generate confidence report     │
    │                                   └──────────────────────────────────┘
    │                                            │
    └────────────────────────────────────────────┘
                         │
                         ↓
            ┌────────────────────────┐
            │  Shared Infrastructure │
            │ - rate-limiter (MCP)   │
            │ - llm-gateway (MCP)    │
            │ - observability-logger │
            │ - github-mcp (NEW)     │
            │ - playwright-docs-mcp  │
            │ - filesystem-mcp       │
            └────────────────────────┘
```

## Scaffolding Breakdown

### 1. Four Agents

#### 1.1 selenium-migration-orchestrator
- **Type**: Orchestrator Agent (A2A)
- **Role**: Pipeline coordinator, owns state machine, handles sequencing and human escalation
- **Capabilities**:
  - `migration-orchestration`: Coordinate migration workflows
  - `state-management`: Manage pipeline state machine
  - `human-escalation`: Handle escalation for manual review
- **MCP Dependencies**: `['llm-gateway', 'observability-logger', 'rate-limiter']`
- **Responsibilities**:
  - Receive migration job requests
  - Delegate to repo-scanner
  - Coordinate converter and validator
  - Manage state transitions
  - Handle human escalation for low-confidence items
  - Publish status updates to observability-logger

#### 1.2 selenium-repo-scanner
- **Type**: Specialist Agent (A2A)
- **Role**: GitHub repo analysis and test extraction
- **Capabilities**:
  - `repo-scanning`: Scan GitHub repositories for Selenium tests
  - `test-extraction`: Extract test structure and intent
- **MCP Dependencies**: `['github-mcp', 'filesystem-mcp', 'llm-gateway', 'observability-logger', 'rate-limiter']`
- **Responsibilities**:
  - Clone GitHub repository via github-mcp
  - Traverse file tree
  - Identify Selenium test files
  - Extract test structure and intent
  - Generate structured migration manifest
  - Log progress to observability-logger

#### 1.3 selenium-playwright-converter
- **Type**: Specialist Agent (A2A)
- **Role**: Code generation from migration manifest
- **Capabilities**:
  - `code-conversion`: Convert Selenium tests to Playwright TypeScript
  - `api-accuracy`: Ensure API accuracy using playwright-docs-mcp
- **MCP Dependencies**: `['playwright-docs-mcp', 'filesystem-mcp', 'llm-gateway', 'observability-logger', 'rate-limiter']`
- **Responsibilities**:
  - Consume migration manifest from repo-scanner
  - Generate Playwright TypeScript test files
  - Query playwright-docs-mcp for API accuracy
  - Use LLM for intelligent conversion
  - Write output files via filesystem-mcp
  - Log conversion progress

#### 1.4 selenium-output-validator
- **Type**: Specialist Agent (A2A)
- **Role**: Quality assurance and confidence reporting
- **Capabilities**:
  - `output-validation`: Review and validate converted files
  - `confidence-reporting`: Generate confidence reports
- **MCP Dependencies**: `['filesystem-mcp', 'llm-gateway', 'observability-logger', 'rate-limiter']`
- **Responsibilities**:
  - Review converted Playwright files
  - Flag low-confidence conversions
  - Generate confidence report with annotations
  - Identify items requiring human review
  - Return validation results to orchestrator

### 2. Two New MCP Servers

#### 2.1 github-mcp
- **Purpose**: Wrap GitHub repo access (clone, file tree, read files)
- **Tools**:
  - `clone_repo(url, target_path)`: Clone GitHub repository
  - `list_files(path, recursive)`: List files in repository
  - `read_file(path)`: Read file contents
  - `get_file_tree(path)`: Get directory tree structure
- **Implementation**: Stateless, deterministic operations
- **Dependencies**: `simple-git` or similar for git operations

#### 2.2 playwright-docs-mcp
- **Purpose**: Searchable reference layer over Playwright docs
- **Tools**:
  - `search_api(query)`: Search Playwright API documentation
  - `get_api_reference(method_name)`: Get detailed API reference
  - `find_equivalent(selenium_method)`: Find Playwright equivalent for Selenium method
  - `get_best_practices()`: Get Playwright best practices
- **Implementation**: Stateless, deterministic operations
- **Data Source**: Playwright documentation (bundled or fetched)

### 3. Filesystem MCP (Check & Wire)
- **Status**: Check if already exists in repo
- **If exists**: Wire it into agents that need file operations
- **If not exists**: Scaffold with tools:
  - `read_file(path)`: Read file contents
  - `write_file(path, content)`: Write file contents
  - `create_directory(path)`: Create directory
  - `list_directory(path)`: List directory contents
  - `delete_file(path)`: Delete file

### 4. Application UI

#### 4.1 Structure
```
app/selenium-migration-ui/
├── src/
│   ├── index.html          # Main HTML template
│   ├── styles.css          # Styling
│   ├── app.ts              # Main application logic
│   ├── components/
│   │   ├── job-form.ts     # Job submission form
│   │   ├── status-view.ts  # Live pipeline status
│   │   ├── results-view.ts # Results review screen
│   │   └── utils.ts        # Shared utilities
│   └── types.ts            # TypeScript types
├── dist/                   # Compiled output
├── package.json
├── tsconfig.json
└── server.ts               # Simple HTTP server
```

#### 4.2 Features
1. **Job Submission Form**:
   - Input field for GitHub repo URL
   - Submit button to trigger migration job
   - Validation and error handling

2. **Live Pipeline Status View**:
   - Shows which agent is currently active
   - Displays what each agent is doing
   - Real-time updates from observability-logger
   - Progress indicators for each stage

3. **Results Review Screen**:
   - Side-by-side view of original Selenium and converted Playwright code
   - Confidence report from validator
   - Highlighted low-confidence items for human review
   - Annotations and notes

4. **Download Action**:
   - Download final Playwright output as ZIP
   - Download confidence report as JSON
   - Download migration manifest

#### 4.3 Technology Stack
- **Frontend**: Plain HTML/CSS/TypeScript (no framework)
- **Server**: Node.js with Express or simple HTTP server
- **Communication**: WebSocket or Server-Sent Events (SSE) for live updates
- **Build**: TypeScript compilation

### 5. Wiring Shared Infrastructure

#### 5.1 Rate-Limiter Integration
- All agents call rate-limiter MCP before external API calls
- Prevents GitHub API rate limiting
- Prevents LLM API rate limiting
- Configuration: Limits per agent, per minute

#### 5.2 LLM-Gateway Integration
- All agents use llm-gateway for LLM calls
- Supports multiple providers (Ollama, OpenAI-compatible)
- Used for:
  - Test intent extraction (repo-scanner)
  - Code generation reasoning (converter)
  - Confidence assessment (validator)

#### 5.3 Observability-Logger Integration
- All agents publish status updates
- Tracks:
  - Agent lifecycle events (start, stop, error)
  - Task progress (started, in-progress, completed)
  - Errors and warnings
  - Performance metrics
- UI subscribes to observability-logger for live updates

## Implementation Details

### Agent Structure Pattern
Each agent follows this structure:
```
marketplace/agents/{agent-name}/
├── src/
│   └── index.ts           # Agent implementation
├── dist/                  # Compiled output
├── package.json
├── tsconfig.json
└── .gitignore
```

### MCP Server Structure Pattern
Each MCP server follows this structure:
```
marketplace/mcp-servers/{server-name}/
├── src/
│   └── index.ts           # MCP server implementation
├── dist/                  # Compiled output
├── package.json
├── tsconfig.json
└── .gitignore
```

### Package.json Pattern
- Name: `@agentic-marketplace/{component-name}`
- Type: `module` (ES modules)
- Main: `./dist/index.js`
- Scripts: `build` (tsc), `dev` (tsc --watch)
- Dependencies: Use workspace:* for internal packages

### Agent Implementation Pattern
1. Extend `Agent` base class
2. Implement abstract methods:
   - `getCapabilities()`: Return array of AgentCapability
   - `getMCPServers()`: Return array of MCP server names
   - `getDescription()`: Return string description
   - `handle(message)`: Handle incoming messages
3. Connect to MCP servers in `start()` method
4. Use `sendMessage()` for A2A communication
5. Call MCP tools via `mcpClient.callTool()`

### MCP Server Implementation Pattern
1. Create `MCPServer` instance
2. Register tools with `server.tool(name, handler)`
3. Call `server.start()` to begin listening
4. Each tool is a pure function: input → output

## Wiring Checklist

- [ ] All agents register with agent registry on startup
- [ ] All agents send heartbeats every 3 seconds
- [ ] All agents call rate-limiter before external API calls
- [ ] All agents use llm-gateway for LLM calls
- [ ] All agents publish to observability-logger for status updates
- [ ] All agents properly handle errors and timeouts
- [ ] UI subscribes to observability-logger for live updates
- [ ] UI can trigger migration jobs via message bus
- [ ] UI displays results from validator agent

## File Organization

```
marketplace/
├── agents/
│   ├── selenium-migration-orchestrator/
│   ├── selenium-repo-scanner/
│   ├── selenium-playwright-converter/
│   └── selenium-output-validator/
└── mcp-servers/
    ├── github-mcp/
    ├── playwright-docs-mcp/
    └── filesystem-mcp/ (if needed)

app/
└── selenium-migration-ui/
```

## README.md Structure

The README will include:
1. **Overview**: What the pipeline does
2. **Architecture**: Agent flow diagram and descriptions
3. **Quick Start**: Installation and running instructions
4. **Agent Descriptions**: What each agent does
5. **MCP Servers**: Available tools and usage
6. **UI Usage**: How to use the job management interface
7. **Configuration**: Environment variables and settings
8. **Development**: How to extend and customize
9. **Troubleshooting**: Common issues and solutions

## Next Steps (Not in Scope)

These are implementation details that will be done after scaffolding:
- Implement actual Selenium test parsing logic
- Implement actual code generation logic
- Implement actual Playwright API mapping
- Add database for job persistence
- Add authentication and authorization
- Add comprehensive error handling
- Add unit and integration tests
- Add performance optimizations

## Success Criteria

✅ All 4 agents scaffold with proper structure and wiring
✅ All 2 new MCP servers scaffold with proper structure
✅ Filesystem-mcp is checked and wired if needed
✅ Application UI scaffolds with all 3 screens
✅ Rate-limiter, llm-gateway, observability-logger are wired into agents
✅ All components follow existing conventions and patterns
✅ Comprehensive README.md explains the pipeline
✅ No business logic implemented - structure and wiring only
✅ All TypeScript code is properly typed
✅ All packages are properly configured in pnpm-workspace.yaml
