# Selenium Migration - Message Flow Documentation

## Overview

This document describes the complete message flow for the Selenium to Playwright migration pipeline. The flow shows how the UI, orchestrator, and specialist agents communicate via the NATS message bus.

## Quick Start

To view the interactive sequence diagram:

1. Open `message-flow.html` in your web browser
2. Click "Save as PNG" to download the diagram as an image
3. Click "Print" to print the diagram

## Message Flow Phases

### Phase 1: Initiation
The user submits a migration request through the UI, which triggers the orchestrator.

```
User → UI Server → Message Bus → Orchestrator Agent
```

### Phase 2: Scanning
The orchestrator delegates to RepoScanner, which fetches the repository and analyzes test files.

```
Orchestrator → RepoScanner → MCP Servers (GitHub, LLM, Filesystem) → Analysis Results
```

### Phase 3: Conversion
Upon receiving scan results, the orchestrator delegates to Converter for code transformation.

```
Orchestrator → Converter → MCP Servers (LLM, Filesystem) → Converted Code
```

### Phase 4: Validation
After conversion, the orchestrator delegates to Validator for quality checks.

```
Orchestrator → Validator → MCP Servers (Filesystem, LLM, Rate Limiter) → Confidence Report
```

### Phase 5: Completion
The orchestrator aggregates results and returns them to the UI server.

```
Orchestrator → UI Server → User → Download Results
```

---

## Message Structure

### Core Message Format (AgentMessage)

All agent-to-agent messages follow this structure:

```typescript
interface AgentMessage {
  from: string;           // Sender agent/component name
  to: string;             // Recipient agent/component name
  task: string;           // Task type: 'scan', 'convert', 'validate', 'migrate'
  payload: any;           // Task-specific data
  requestId?: string;     // Unique identifier for request/response correlation
  timestamp?: Date;       // When message was sent
}
```

---

## Sequence Diagram Explained

### Step 1: User Submit Migration Request
**Message Fields:**
- `repoUrl` (string): GitHub repository URL
- `jobId` (string): Unique identifier (format: "job-{timestamp}-{random}")

### Step 2: POST /api/migrate
The UI server forwards the request to the message bus.

**Request Body:**
```json
{
  "repoUrl": "https://github.com/user/selenium-tests",
  "jobId": "job-1709840400000-a1b2c3d"
}
```

### Step 3: Publish Message to agent.orchestrator
The message bus routes the request to the orchestrator agent.

**Message:**
```typescript
{
  from: "ui",
  to: "agent",
  task: "migrate",
  payload: {
    repoUrl: "https://github.com/user/selenium-tests",
    jobId: "job-1709840400000-a1b2c3d"
  }
}
```

### Step 4: Create Job Entry
The orchestrator creates and stores job metadata in memory.

**Job Object:**
```typescript
{
  jobId: "job-1709840400000-a1b2c3d",
  repoUrl: "https://github.com/user/selenium-tests",
  state: "scanning",
  startTime: 2024-03-07T10:00:00Z,
  progress: {
    scanned: false,
    converted: false,
    validated: false
  },
  results: null,
  error: null
}
```

### Step 5: Publish Scan Request
The orchestrator sends the scanning task to RepoScanner.

**Message:**
```typescript
{
  from: "orchestrator",
  to: "repo-scanner",
  task: "scan",
  payload: {
    jobId: "job-1709840400000-a1b2c3d",
    repoUrl: "https://github.com/user/selenium-tests"
  }
}
```

### Step 6-12: Scanning Phase

**MCP Call 1: github-mcp.fetch_repository()**
```
Input: { repoUrl: "https://github.com/user/selenium-tests" }
Output: { files: [...], structure: {...} }
```

**MCP Call 2: filesystem-mcp.extract_tests()**
```
Input: { files: [...] }
Output: { testFiles: [...], summary: {...} }
```

**MCP Call 3: llm-gateway.analyze_test_intent()**
```
Input: { manifest: {...} }
Output: { intent: "...", metadata: {...} }
```

### Step 13: Publish Scan Complete
RepoScanner returns results back to orchestrator.

**Result Message:**
```typescript
{
  jobId: "job-1709840400000-a1b2c3d",
  manifest: {
    repoUrl: "https://github.com/user/selenium-tests",
    scanDate: "2024-03-07T10:00:15Z",
    testFiles: [
      {
        path: "test/login.spec.js",
        framework: "selenium",
        testCount: 5,
        intent: "Login functionality tests"
      }
    ],
    summary: {
      totalFiles: 15,
      totalTests: 45,
      frameworks: ["selenium"]
    }
  },
  status: "success",
  duration: 5000
}
```

### Step 15: Update Progress
The orchestrator updates the job state.

```typescript
{
  ...previousJob,
  state: "converting",
  progress: {
    scanned: true,      // ← Updated
    converted: false,
    validated: false
  }
}
```

### Step 16-21: Conversion Phase

**MCP Call 1: llm-gateway.convert_selenium_to_playwright()**
```
Input: { manifest: {...}, batchSize: 5 }
Output: { files: [...], conversions: [...] }
```

**MCP Call 2: filesystem-mcp.prepare_project_structure()**
```
Input: { projectName: "...", files: [...] }
Output: { created: true, path: "..." }
```

### Step 22: Publish Convert Complete
Converter returns converted code back to orchestrator.

**Result Message:**
```typescript
{
  jobId: "job-1709840400000-a1b2c3d",
  convertedFiles: [
    {
      originalPath: "test/login.spec.js",
      newPath: "tests/auth/login.spec.ts",
      content: "import { test, expect } from '@playwright/test';\n...",
      conversionNotes: ["Used page.goto() for navigation"],
      isScaffold: false
    },
    {
      originalPath: "N/A",
      newPath: "playwright.config.ts",
      content: "export default { ... }",
      conversionNotes: ["Generated configuration"],
      isScaffold: true
    }
  ],
  status: "success",
  duration: 8000
}
```

### Step 24: Update Progress to Validating
The orchestrator transitions to validation phase.

```typescript
{
  ...previousJob,
  state: "validating",
  progress: {
    scanned: true,
    converted: true,    // ← Updated
    validated: false
  }
}
```

### Step 25-34: Validation Phase

**MCP Call 1: filesystem-mcp.validate_files()**
```
Input: { files: [...] }
Output: { valid: true, issues: [] }
```

**MCP Call 2: llm-gateway.quality_check()**
```
Input: { files: [...] }
Output: { score: 92, confidence: 0.95, warnings: [...], recommendations: [...] }
```

**MCP Call 3: rate-limiter.check_api_usage()**
```
Input: { jobId: "..." }
Output: { remaining: 450, reset: 1234567890 }
```

### Step 35: Publish Validate Complete
Validator returns confidence report and validation results.

**Result Message:**
```typescript
{
  jobId: "job-1709840400000-a1b2c3d",
  confidenceReport: {
    totalFiles: 16,
    highConfidenceFiles: 14,
    lowConfidenceFiles: 2,
    lowConfidenceItems: [
      {
        file: "test/advanced.spec.js",
        issue: "Complex Selenium API usage",
        confidence: 0.72,
        recommendation: "Needs manual review"
      }
    ],
    overallConfidence: 0.91,
    validationDate: "2024-03-07T10:00:45Z"
  },
  status: "success",
  duration: 3000
}
```

### Step 36: Update Job to Complete
The orchestrator marks the job as complete and stores final results.

```typescript
{
  jobId: "job-1709840400000-a1b2c3d",
  repoUrl: "https://github.com/user/selenium-tests",
  state: "complete",
  startTime: "2024-03-07T10:00:00Z",
  completionTime: "2024-03-07T10:00:50Z",
  progress: {
    scanned: true,
    converted: true,
    validated: true    // ← All complete
  },
  results: {
    scanning: {...},
    conversion: {...},
    validation: {...}
  }
}
```

### Step 37: Return Job Results
The orchestrator sends aggregated results back to the UI server.

**Final Response:**
```typescript
{
  jobId: "job-1709840400000-a1b2c3d",
  status: "complete",
  results: {
    scanning: {...},
    conversion: {...},
    validation: {...}
  },
  convertedFiles: [...],       // All 16 files
  confidenceReport: {...},     // Aggregated metrics
  totalDuration: 16000,        // Total: 5s + 8s + 3s
  downloadUrl: "/api/jobs/job-1709840400000-a1b2c3d/download"
}
```

### Step 38: Display Results
The UI server returns formatted results to the user for download and review.

---

## Topic Naming Convention

Messages are published to NATS topics following these patterns:

| Pattern | Description | Example |
|---------|-------------|---------|
| `agent.{name}` | Send task to specific agent | `agent.repo-scanner` |
| `response.{agentName}` | Response from specific agent | `response.orchestrator` |
| `events.{type}` | System events | `events.agent-started` |

---

## Error Handling

If any agent encounters an error, it publishes an error response:

```typescript
{
  jobId: "job-1709840400000-a1b2c3d",
  status: "error",
  error: "Repository not found",
  phase: "scanning",
  duration: 2000
}
```

The orchestrator catches this and:
1. Updates the job state to "error"
2. Stores the error message
3. Returns error response to UI

---

## Performance Characteristics

| Phase | Typical Duration | Bottleneck |
|-------|------------------|-----------|
| Scanning | 3-10s | GitHub API rate limits, LLM inference |
| Conversion | 5-15s | LLM processing time per file |
| Validation | 2-5s | File I/O, LLM quality checks |
| **Total** | **10-30s** | Depends on repo size |

---

## Debugging Tips

1. **Enable NATS logging**: Set `DEBUG=nats:*` environment variable
2. **Monitor message bus**: Use NATS web UI at `http://localhost:8222`
3. **Check job status**: Query `/api/jobs/{jobId}` endpoint
4. **Review agent logs**: Each agent logs to console with `[AgentName]` prefix
5. **Inspect MCP calls**: Add logging in MCP server connection code

---

## Related Files

- **UI Implementation**: `../src/app.ts`
- **Orchestrator Agent**: `../../marketplace/agents/selenium-migration-orchestrator/src/index.ts`
- **Message Bus**: `../../platform/message-bus/src/index.ts`
- **Architecture Overview**: `../../../ARCHITECTURE_OVERVIEW.md`
