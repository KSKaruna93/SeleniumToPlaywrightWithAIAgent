# Documentation - Selenium Migration UI

This directory contains comprehensive documentation for the Selenium to Playwright migration pipeline, including interactive diagrams and detailed message flow specifications.

## Files Overview

### 1. `message-flow.html` ⭐ INTERACTIVE DIAGRAM

An interactive HTML file that displays the complete message flow sequence diagram.

**How to use:**
1. Open the file in any web browser (Firefox, Chrome, Safari, Edge)
2. The diagram shows 38 sequential steps across 7 participants
3. Each step is numbered and clearly labeled with message field information

**Features:**
- ✅ **Process Overview**: Quick summary of the 3 main phases
- ✅ **Full Sequence Diagram**: Complete message flow with numbered steps
- ✅ **Field Descriptions**: Detailed type information for each message
- ✅ **Export Options**: 
  - Download as PNG: Click the "📥 Save as PNG" button
  - Print: Click the "🖨️ Print" button
  - Take screenshot: Use your browser's screenshot tool (F12 → Capture)

**Browser Compatibility:**
- Chrome/Chromium ✅
- Firefox ✅
- Safari ✅
- Edge ✅

### 2. `MESSAGE_FLOW.md` 📖 DETAILED DOCUMENTATION

Comprehensive markdown documentation describing every step of the message flow.

**Sections:**
- **Overview**: High-level system description
- **Quick Start**: How to view diagrams
- **Message Flow Phases**: 5-phase breakdown
- **Message Structure**: Core AgentMessage format
- **Sequence Diagram Explained**: Line-by-line breakdown with examples
- **Topic Naming Convention**: NATS topic patterns
- **Error Handling**: Error response handling
- **Performance Characteristics**: Timing expectations
- **Debugging Tips**: Troubleshooting guide

**How to use:**
1. Open in any markdown reader (GitHub, VS Code, etc.)
2. Check specific phases for detailed field information
3. Reference message format examples for implementation
4. Use for understanding the complete workflow

---

## Message Flow Summary

### 5 Phases Explained

```
Phase 1: INITIATION
├─ User submits migration request with GitHub URL
├─ UI creates unique jobId and sends to Express server
└─ Express server forwards to NATS message bus

Phase 2: SCANNING
├─ Orchestrator delegates to RepoScanner agent
├─ RepoScanner connects to GitHub MCP to fetch repository
├─ Extracts test files and analyzes test intent via LLM
└─ Returns manifest with discovered test files

Phase 3: CONVERSION
├─ Orchestrator delegates to Converter agent
├─ Converter uses LLM Gateway to translate Selenium → Playwright
├─ Generates scaffold files (config, package.json)
└─ Returns converted code and project structure

Phase 4: VALIDATION
├─ Orchestrator delegates to Validator agent
├─ Validator checks file correctness and quality
├─ Generates confidence scores and identifies issues
└─ Returns validation results and confidence report

Phase 5: COMPLETION
├─ Orchestrator aggregates results from all 3 agents
├─ Stores final job results
└─ Returns to UI server for user download
```

---

## Key Concepts

### Message Bus (NATS)
- **Protocol**: Asynchronous publish/subscribe
- **Purpose**: Enables Agent-to-Agent (A2A) communication
- **Transport**: JSON messages over NATS subjects (topics)

### Agents vs MCP Servers
| Agents | MCP Servers |
|--------|------------|
| Intelligent, stateful | Deterministic tools |
| Use LLM reasoning | Pure functions |
| Communicate via NATS | Connected via stdio |
| Examples: Orchestrator, RepoScanner | Examples: github-mcp, llm-gateway |

### Message Topics
- `agent.{name}` - Send task to agent (e.g., `agent.repo-scanner`)
- `response.{source}` - Response from agent (e.g., `response.orchestrator`)
- `events.{type}` - System events (e.g., `events.agent-started`)

---

## Step-by-Step Flow

```
Step 1:   User → UI (repoUrl, jobId)
Step 2:   UI → Express Server (/api/migrate)
Step 3:   Express → NATS (agent.orchestrator)
Step 4:   Orchestrator creates job (state=scanning)
Step 5:   Orchestrator → NATS (agent.repo-scanner)
Step 6:   RepoScanner receives task
Step 7:   RepoScanner → github-mcp (fetch_repository)
Step 8:   github-mcp returns repository data
Step 9:   RepoScanner → filesystem-mcp (extract_tests)
Step 10:  filesystem-mcp returns test files
Step 11:  RepoScanner → llm-gateway (analyze_test_intent)
Step 12:  llm-gateway returns analysis
Step 13:  RepoScanner → NATS (response.orchestrator)
Step 14:  Orchestrator receives scan results
Step 15:  Orchestrator updates progress (state=converting)
Step 16:  Orchestrator → NATS (agent.converter)
Step 17:  Converter receives task
Step 18:  Converter → llm-gateway (convert_selenium_to_playwright)
Step 19:  llm-gateway returns converted code
Step 20:  Converter → filesystem-mcp (prepare_project_structure)
Step 21:  filesystem-mcp returns project setup
Step 22:  Converter → NATS (response.orchestrator)
Step 23:  Orchestrator receives conversion results
Step 24:  Orchestrator updates progress (state=validating)
Step 25:  Orchestrator → NATS (agent.validator)
Step 26:  Validator receives task
Step 27:  Validator → filesystem-mcp (validate_files)
Step 28:  filesystem-mcp returns validation results
Step 29:  Validator → llm-gateway (quality_check)
Step 30:  llm-gateway returns quality metrics
Step 31:  Validator → rate-limiter (check_api_usage)
Step 32:  rate-limiter returns usage stats
Step 33:  Validator → NATS (response.orchestrator)
Step 34:  Orchestrator receives validation results
Step 35:  Orchestrator updates job (state=complete)
Step 36:  Orchestrator → UI Server (job results)
Step 37:  UI Server receives complete job
Step 38:  UI displays results to user
```

---

## Message Payload Examples

### Scanning Phase Input
```json
{
  "from": "orchestrator",
  "to": "repo-scanner",
  "task": "scan",
  "payload": {
    "jobId": "job-1709840400000-abc123",
    "repoUrl": "https://github.com/user/selenium-tests"
  }
}
```

### Conversion Phase Input
```json
{
  "from": "orchestrator",
  "to": "converter",
  "task": "convert",
  "payload": {
    "jobId": "job-1709840400000-abc123",
    "manifest": {
      "repoUrl": "https://github.com/user/selenium-tests",
      "testFiles": [
        {
          "path": "test/login.spec.js",
          "framework": "selenium",
          "testCount": 5
        }
      ]
    }
  }
}
```

### Validation Phase Input
```json
{
  "from": "orchestrator",
  "to": "validator",
  "task": "validate",
  "payload": {
    "jobId": "job-1709840400000-abc123",
    "convertedFiles": [
      {
        "originalPath": "test/login.spec.js",
        "newPath": "tests/auth/login.spec.ts",
        "content": "import { test, expect } from '@playwright/test';\n..."
      }
    ]
  }
}
```

---

## Viewing the Diagrams

### Option 1: Interactive HTML (Recommended)
```bash
# Open message-flow.html in your browser
open message-flow.html          # macOS
start message-flow.html         # Windows
xdg-open message-flow.html      # Linux
```

### Option 2: Export to PNG
1. Open `message-flow.html` in browser
2. Click "📥 Save as PNG" button
3. File downloads as `selenium-migration-message-flow.png`

### Option 3: Print to PDF
1. Open `message-flow.html` in browser
2. Click "🖨️ Print" button or use Ctrl+P
3. Select "Save as PDF" printer
4. Save the PDF file

### Option 4: Read Markdown
```bash
# View in terminal
cat MESSAGE_FLOW.md

# Open in editor
code MESSAGE_FLOW.md
less MESSAGE_FLOW.md
```

---

## Troubleshooting

### Diagram Not Loading?
- Check browser console for errors (F12)
- Ensure JavaScript is enabled
- Try a different browser
- Clear browser cache and reload

### Can't Export to PNG?
- Try the Print option instead (Ctrl+P → Save as PDF)
- Use browser's screenshot tool (F12 → Capture)
- Take a regular screenshot (Windows: Win+Shift+S, macOS: Cmd+Shift+4)

### Need Different Format?
- Markdown: See `MESSAGE_FLOW.md`
- Print-friendly: Use browser Print feature
- PDF: Print to PDF
- SVG: Use browser's "Inspect Element" on the SVG
- High-resolution PNG: Use a higher DPI setting when printing to PDF

---

## For Developers

### Understanding the Architecture
1. Start with the 5-phase overview above
2. Review each message structure and payload
3. Check MCP server connections in agent implementations
4. Debug message flow using NATS monitoring

### Implementation Reference
- **UI**: `../src/app.ts` - HTTP endpoint and polling
- **Orchestrator**: `../../marketplace/agents/selenium-migration-orchestrator/src/index.ts`
- **RepoScanner**: `../../marketplace/agents/selenium-repo-scanner/src/index.ts`
- **Converter**: `../../marketplace/agents/selenium-playwright-converter/src/index.ts`
- **Validator**: `../../marketplace/agents/selenium-output-validator/src/index.ts`
- **Message Bus**: `../../platform/message-bus/src/index.ts`

### Monitoring Message Flow
```bash
# Watch NATS messages in real-time
nats sub "agent.>" --raw-output

# Monitor all events
nats sub "events.>" --raw-output

# Listen for specific agent responses
nats sub "response.orchestrator" --raw-output
```

---

## Related Documentation

- **Full Architecture**: `../../../ARCHITECTURE_OVERVIEW.md`
- **System Design**: `../../../plans/selenium-playwright-migration-plan.md`
- **Project Structure**: Workspace monorepo documentation

---

**Last Updated**: March 2026
**Diagram Format**: Mermaid (compatible with GitHub, VS Code, GitLab)
**Status**: Production Ready ✅
