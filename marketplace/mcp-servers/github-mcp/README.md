# GitHub MCP Server

A Model Context Protocol (MCP) server that provides programmatic access to GitHub repositories with three core capabilities:

1. **Clone/Access Repository** - Clone a GitHub repository to a local filesystem
2. **Traverse File Tree** - List files and directories with recursive support
3. **Read File Contents** - Read individual file contents with safety limits

## Quick Start

### Installation

```bash
cd marketplace/mcp-servers/github-mcp
pnpm install
pnpm build
```

### Running Tests

```bash
npx tsx test-github-mcp.ts
```

Expected output:
```
╔════════════════════════════════════════════════════════════╗
║         GitHub MCP Server - Integration Tests              ║
╚════════════════════════════════════════════════════════════╝

=== TEST 1: Clone Repository ===
✓ Repository cloned successfully

=== TEST 2: List Files (Non-Recursive) ===
✓ Listed 1 items

=== TEST 3: Get File Tree (Recursive) ===
✓ Retrieved file tree with 1 items

=== TEST 4: Read File Contents ===
✓ File read successfully

╔════════════════════════════════════════════════════════════╗
║                  ✓ All Tests Passed!                       ║
╚════════════════════════════════════════════════════════════╝
```

## Tools

### `clone_repo`

Clone a GitHub repository to a local path.

**Parameters:**
- `url` (string, required): GitHub repository URL
- `targetPath` (string, optional): Destination path

**Example:**
```json
{
  "url": "https://github.com/octocat/Hello-World.git",
  "targetPath": "/tmp/my-repo"
}
```

**Response:**
```json
{
  "success": true,
  "url": "https://github.com/octocat/Hello-World.git",
  "path": "/tmp/my-repo",
  "owner": "octocat",
  "repo": "Hello-World",
  "message": "Repository cloned successfully to /tmp/my-repo"
}
```

### `list_files`

List files and directories in a repository path.

**Parameters:**
- `path` (string, required): Directory path to list
- `recursive` (boolean, optional): Recursively list all files (default: false)

**Example:**
```json
{
  "path": "/tmp/my-repo",
  "recursive": false
}
```

**Response:**
```json
{
  "success": true,
  "path": "/tmp/my-repo",
  "recursive": false,
  "fileCount": 1,
  "files": [
    {
      "path": "README",
      "type": "file",
      "size": 14
    }
  ],
  "message": "Listed 1 items"
}
```

### `read_file`

Read the contents of a file.

**Parameters:**
- `path` (string, required): Full path to the file

**Example:**
```json
{
  "path": "/tmp/my-repo/README"
}
```

**Response:**
```json
{
  "success": true,
  "path": "/tmp/my-repo/README",
  "size": 14,
  "content": "Hello World!\n",
  "message": "File read successfully (14 bytes)"
}
```

### `get_file_tree`

Get a complete recursive file tree structure.

**Parameters:**
- `path` (string, required): Root directory path

**Example:**
```json
{
  "path": "/tmp/my-repo"
}
```

**Response:**
```json
{
  "success": true,
  "path": "/tmp/my-repo",
  "fileCount": 1,
  "files": [
    {
      "path": "README",
      "type": "file",
      "size": 14
    }
  ],
  "message": "File tree retrieved successfully (1 items)"
}
```

## Architecture

### Dependencies

- **simple-git** (v3.20.0) - Git operations
- **octokit** (v3.1.0) - GitHub API (for future enhancements)
- **@agentic-marketplace/sdk** - MCP Server framework

### Implementation Details

The server is built on the MCP Server pattern from `@agentic-marketplace/sdk`:

```typescript
const server = new MCPServer('github-mcp');

server.tool('clone_repo', async (params) => {
  // Implementation
});

server.tool('list_files', async (params) => {
  // Implementation
});

server.tool('read_file', async (params) => {
  // Implementation
});

server.tool('get_file_tree', async (params) => {
  // Implementation
});

server.start();
```

## Features

✅ **Clone Repositories** - Clone any public GitHub repository  
✅ **File Traversal** - Recursive and non-recursive file listing  
✅ **File Reading** - Read file contents with 1MB size limit  
✅ **Error Handling** - Comprehensive error messages  
✅ **Safety** - Automatic filtering of hidden files and node_modules  
✅ **Performance** - Depth limiting to prevent infinite recursion  

## Testing

The test script (`test-github-mcp.ts`) exercises all four capabilities:

1. **Clone Repository** - Clones `https://github.com/octocat/Hello-World.git`
2. **List Files** - Lists top-level files in the cloned repository
3. **Get File Tree** - Recursively retrieves the complete file tree
4. **Read File** - Reads the first file found in the repository

Run tests with:
```bash
npx tsx test-github-mcp.ts
```

## File Structure

```
marketplace/mcp-servers/github-mcp/
├── src/
│   └── index.ts              # Main server implementation
├── dist/
│   ├── index.js              # Compiled JavaScript
│   └── index.d.ts            # TypeScript declarations
├── test-github-mcp.ts        # Integration test script
├── IMPLEMENTATION.md         # Detailed implementation guide
├── README.md                 # This file
├── package.json              # Dependencies and scripts
└── tsconfig.json             # TypeScript configuration
```

## Building

```bash
pnpm build
```

This compiles TypeScript to JavaScript in the `dist/` directory.

## Error Handling

All tools return a consistent error response format:

```json
{
  "success": false,
  "error": "Error message",
  "message": "Failed to [operation]: Error message"
}
```

## Security Considerations

- **Path Validation** - Validates paths are within cloned repositories
- **File Size Limits** - Maximum 1MB per file to prevent memory issues
- **Hidden File Filtering** - Automatically skips sensitive files
- **Temporary Storage** - Uses `/tmp` for cloned repositories with auto-cleanup

## Future Enhancements

- GitHub API integration for API-based file access (no clone needed)
- Shallow cloning support for faster operations
- Branch and tag support
- File search functionality
- Diff support between commits
- GitHub token authentication for private repositories

## See Also

- [IMPLEMENTATION.md](./IMPLEMENTATION.md) - Detailed implementation guide
- [test-github-mcp.ts](./test-github-mcp.ts) - Integration test script
