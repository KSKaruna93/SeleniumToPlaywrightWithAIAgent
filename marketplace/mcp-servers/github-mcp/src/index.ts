import { MCPServer } from '@agentic-marketplace/sdk';
import { promises as fs } from 'fs';
import path from 'path';
import { simpleGit } from 'simple-git';
import { Octokit } from 'octokit';

const server = new MCPServer('github-mcp');

// Helper: Extract owner and repo from GitHub URL
function parseGitHubUrl(url: string): { owner: string; repo: string } {
  const match = url.match(/github\.com[:/]([^/]+)\/([^/.]+)(\.git)?$/);
  if (!match) {
    throw new Error(`Invalid GitHub URL: ${url}`);
  }
  return { owner: match[1], repo: match[2] };
}

// Helper: Get temp directory for clones
function getTempCloneDir(owner: string, repo: string): string {
  return path.join('/tmp', `github-mcp-${owner}-${repo}-${Date.now()}`);
}

// Helper: Recursively build file tree
async function buildFileTree(
  dirPath: string,
  relativePath: string = '',
  maxDepth: number = 10,
  currentDepth: number = 0
): Promise<Array<{ path: string; type: 'file' | 'directory'; size?: number }>> {
  if (currentDepth >= maxDepth) return [];

  const files: Array<{ path: string; type: 'file' | 'directory'; size?: number }> = [];

  try {
    const entries = await fs.readdir(dirPath, { withFileTypes: true });

    for (const entry of entries) {
      // Skip hidden files and common ignore patterns
      if (entry.name.startsWith('.') || entry.name === 'node_modules') {
        continue;
      }

      const fullPath = path.join(dirPath, entry.name);
      const relPath = relativePath ? `${relativePath}/${entry.name}` : entry.name;

      if (entry.isDirectory()) {
        files.push({ path: relPath, type: 'directory' });
        // Recursively add subdirectory contents
        const subFiles = await buildFileTree(fullPath, relPath, maxDepth, currentDepth + 1);
        files.push(...subFiles);
      } else {
        const stat = await fs.stat(fullPath);
        files.push({ path: relPath, type: 'file', size: stat.size });
      }
    }
  } catch (error) {
    console.error(`Error reading directory ${dirPath}:`, error);
  }

  return files;
}

// Tool: Clone or access repository
server.tool(
  'clone_repo',
  async ({ url, targetPath }: { url: string; targetPath?: string }) => {
    try {
      const { owner, repo } = parseGitHubUrl(url);
      const clonePath = targetPath || getTempCloneDir(owner, repo);

      console.log(`[github-mcp] Cloning repository: ${url} to ${clonePath}`);

      // Create parent directory if needed
      await fs.mkdir(path.dirname(clonePath), { recursive: true });

      // Clone the repository
      const git = simpleGit();
      await git.clone(url, clonePath);

      return {
        success: true,
        url,
        path: clonePath,
        owner,
        repo,
        message: `Repository cloned successfully to ${clonePath}`,
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        error: errorMessage,
        message: `Failed to clone repository: ${errorMessage}`,
      };
    }
  }
);

// Tool: List files in repository
server.tool(
  'list_files',
  async ({ path: dirPath, recursive = false }: { path: string; recursive?: boolean }) => {
    try {
      console.log(`[github-mcp] Listing files in: ${dirPath} (recursive: ${recursive})`);

      if (!dirPath) {
        throw new Error('Path is required');
      }

      const stat = await fs.stat(dirPath);
      if (!stat.isDirectory()) {
        throw new Error(`Path is not a directory: ${dirPath}`);
      }

      let files: Array<{ path: string; type: 'file' | 'directory'; size?: number }> = [];

      if (recursive) {
        files = await buildFileTree(dirPath);
      } else {
        const entries = await fs.readdir(dirPath, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.name.startsWith('.') || entry.name === 'node_modules') {
            continue;
          }

          const fullPath = path.join(dirPath, entry.name);
          const stat = await fs.stat(fullPath);

          files.push({
            path: entry.name,
            type: entry.isDirectory() ? 'directory' : 'file',
            size: entry.isFile() ? stat.size : undefined,
          });
        }
      }

      return {
        success: true,
        path: dirPath,
        recursive,
        fileCount: files.length,
        files,
        message: `Listed ${files.length} items`,
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        error: errorMessage,
        message: `Failed to list files: ${errorMessage}`,
      };
    }
  }
);

// Tool: Read file contents
server.tool('read_file', async ({ path: filePath }: { path: string }) => {
  try {
    console.log(`[github-mcp] Reading file: ${filePath}`);

    if (!filePath) {
      throw new Error('File path is required');
    }

    const stat = await fs.stat(filePath);
    if (!stat.isFile()) {
      throw new Error(`Path is not a file: ${filePath}`);
    }

    // Limit file size to 1MB to avoid memory issues
    if (stat.size > 1024 * 1024) {
      return {
        success: false,
        error: 'File too large',
        message: `File is too large (${stat.size} bytes). Maximum size is 1MB.`,
      };
    }

    const content = await fs.readFile(filePath, 'utf-8');

    return {
      success: true,
      path: filePath,
      size: stat.size,
      content,
      message: `File read successfully (${stat.size} bytes)`,
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: errorMessage,
      message: `Failed to read file: ${errorMessage}`,
    };
  }
});

// Tool: Get directory tree structure
server.tool('get_file_tree', async ({ path: dirPath }: { path: string }) => {
  try {
    console.log(`[github-mcp] Getting file tree for: ${dirPath}`);

    if (!dirPath) {
      throw new Error('Path is required');
    }

    const stat = await fs.stat(dirPath);
    if (!stat.isDirectory()) {
      throw new Error(`Path is not a directory: ${dirPath}`);
    }

    const files = await buildFileTree(dirPath);

    return {
      success: true,
      path: dirPath,
      fileCount: files.length,
      files,
      message: `File tree retrieved successfully (${files.length} items)`,
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      error: errorMessage,
      message: `Failed to get file tree: ${errorMessage}`,
    };
  }
});

server.start();
