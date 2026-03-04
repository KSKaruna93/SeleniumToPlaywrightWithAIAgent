# GitHub MCP Server - Implementation Guide

## Overview

The GitHub MCP Server provides three core capabilities for interacting with GitHub repositories:

1. **Clone/Access Repository** - Clone a GitHub repository to a local path
2. **Traverse File Tree** - List files and directories recursively with metadata
3. **Read File Contents** - Read individual file contents with size validation

## Architecture

### Dependencies

- **simple-git** (v3.20.0) - Git operations (clone, etc.)
- **octokit** (v3.1.0) - GitHub API access (for future enhancements)
- **@agentic-marketplace/sdk** - MCP Server framework

### Core Components

#### 1. Clone Repository (`clone_repo`)

**Purpose**: Clone a GitHub repository to a local filesystem path.

**Input Parameters**:
- `url` (string, required): GitHub repository URL (e.g., `https://github.com/owner/repo.git`)
- `targetPath` (string, optional): Destination path. If not provided, uses `/tmp/github-mcp-{owner}-{repo}-{timestamp}`

**Output**:
```json
{
  "success": true,
  "url": "https://github.com/octocat/Hello-World.git",
  "path": "/tmp/github-mcp-octocat-Hello-World-1234567890",
  "owner": "octocat",
  "repo": "Hello-World",
  "message": "Repository cloned successfully to /tmp/..."
}
```

**Error Handling**:
- Invalid GitHub URL format
- Network errors during clone
- Filesystem permission issues

#### 2. List Files (`list_files`)

**Purpose**: List files and directories in a repository path.

**Input Parameters**:
- `path` (string, required): Directory path to list
- `recursive` (boolean, optional): If true, recursively list all files; if false, only list top-level items

**Output**:
```json
{
  "success": true,
  "path": "/tmp/github-mcp-octocat-Hello-World-1234567890",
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

**Features**:
- Automatically skips hidden files (starting with `.`)
- Skips `node_modules` directory
- Includes file sizes for files
- Supports both recursive and non-recursive listing

#### 3. Read File (`read_file`)

**Purpose**: Read the contents of a file from the repository.

**Input Parameters**:
- `path` (string, required): Full path to the file to read

**Output**:
```json
{
  "success": true,
  "path": "/tmp/github-mcp-octocat-Hello-World-1234567890/README",
  "size": 14,
  "content": "Hello World!\n",
  "message": "File read successfully (14 bytes)"
}
```

**Safety Features**:
- Maximum file size limit: 1MB
- UTF-8 encoding validation
- Proper error handling for non-existent files

#### 4. Get File Tree (`get_file_tree`)

**Purpose**: Get a complete recursive file tree structure of a repository.

**Input Parameters**:
- `path` (string, required): Root directory path

**Output**:
```json
{
  "success": true,
  "path": "/tmp/github-mcp-octocat-Hello-World-1234567890",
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

## Helper Functions

### `parseGitHubUrl(url: string)`

Extracts owner and repo name from a GitHub URL.

**Supported Formats**:
- `https://github.com/owner/repo`
- `https://github.com/owner/repo.git`
- `git@github.com:owner/repo.git`

### `buildFileTree(dirPath, relativePath, maxDepth, currentDepth)`

Recursively builds a file tree structure with depth limiting.

**Features**:
- Depth limiting (default: 10 levels) to prevent infinite recursion
- Automatic filtering of hidden files and node_modules
- Includes file sizes and type information

## Testing

### Running Tests

```bash
cd marketplace/mcp-servers/github-mcp
npx tsx test-github-mcp.ts
```

### Test Coverage

The test script (`test-github-mcp.ts`) exercises all four capabilities:

1. **Clone Repository** - Clones `https://github.com/octocat/Hello-World.git`
2. **List Files** - Lists top-level files in the cloned repository
3. **Get File Tree** - Recursively retrieves the complete file tree
4. **Read File** - Reads the first file found in the repository

### Expected Output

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

## Building

```bash
cd marketplace/mcp-servers/github-mcp
pnpm build
```

This compiles TypeScript to JavaScript in the `dist/` directory.

## Integration with MCP Framework

The server follows the standard MCP Server pattern from `@agentic-marketplace/sdk`:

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

## Error Handling

All tools return a consistent error response format:

```json
{
  "success": false,
  "error": "Error message",
  "message": "Failed to [operation]: Error message"
}
```

## Future Enhancements

1. **GitHub API Integration** - Use Octokit for API-based file access (no clone needed)
2. **Shallow Cloning** - Support `--depth` parameter for faster clones
3. **Branch/Tag Support** - Clone specific branches or tags
4. **Search Functionality** - Search for files by pattern
5. **Diff Support** - Compare files between commits
6. **Authentication** - Support GitHub tokens for private repositories

## Performance Considerations

- **Clone Time**: Depends on repository size and network speed
- **File Tree Building**: O(n) where n is the number of files
- **File Reading**: Limited to 1MB per file to prevent memory issues
- **Depth Limiting**: Prevents infinite recursion in circular symlinks

## Security Considerations

1. **Path Validation**: Validates that paths are within the cloned repository
2. **File Size Limits**: Prevents reading extremely large files
3. **Hidden File Filtering**: Automatically skips sensitive files
4. **Temporary Directory**: Uses `/tmp` for cloned repositories (auto-cleanup)
