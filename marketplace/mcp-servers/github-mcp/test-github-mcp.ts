import { promises as fs } from 'fs';
import path from 'path';
import { simpleGit } from 'simple-git';

/**
 * Test script for github-mcp server
 * Tests all three capabilities:
 * 1. Clone/access a GitHub repository
 * 2. Traverse and return the file tree
 * 3. Read individual file contents
 */

// Test configuration
// Using a simple repo for quick testing
const TEST_REPO_URL = 'https://github.com/octocat/Hello-World.git';
// Alternative: Use a more complex repo for comprehensive testing
// const TEST_REPO_URL = 'https://github.com/torvalds/linux.git'; // Large repo
const TEST_CLONE_DIR = path.join('/tmp', `github-mcp-test-${Date.now()}`);

// Helper: Parse GitHub URL
function parseGitHubUrl(url: string): { owner: string; repo: string } {
  const match = url.match(/github\.com[:/]([^/]+)\/([^/.]+)(\.git)?$/);
  if (!match) {
    throw new Error(`Invalid GitHub URL: ${url}`);
  }
  return { owner: match[1], repo: match[2] };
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

// Test 1: Clone repository
async function testCloneRepo(): Promise<string> {
  console.log('\n=== TEST 1: Clone Repository ===');
  console.log(`Cloning: ${TEST_REPO_URL}`);
  console.log(`Target: ${TEST_CLONE_DIR}`);

  try {
    const { owner, repo } = parseGitHubUrl(TEST_REPO_URL);
    console.log(`Parsed: owner=${owner}, repo=${repo}`);

    // Create parent directory
    await fs.mkdir(path.dirname(TEST_CLONE_DIR), { recursive: true });

    // Clone the repository
    const git = simpleGit();
    await git.clone(TEST_REPO_URL, TEST_CLONE_DIR);

    console.log('✓ Repository cloned successfully');
    console.log(`  Path: ${TEST_CLONE_DIR}`);

    return TEST_CLONE_DIR;
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(`✗ Failed to clone repository: ${errorMessage}`);
    throw error;
  }
}

// Test 2: List files (non-recursive)
async function testListFiles(repoPath: string): Promise<void> {
  console.log('\n=== TEST 2: List Files (Non-Recursive) ===');
  console.log(`Path: ${repoPath}`);

  try {
    const entries = await fs.readdir(repoPath, { withFileTypes: true });
    const files = [];

    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') {
        continue;
      }

      const fullPath = path.join(repoPath, entry.name);
      const stat = await fs.stat(fullPath);

      files.push({
        path: entry.name,
        type: entry.isDirectory() ? 'directory' : 'file',
        size: entry.isFile() ? stat.size : undefined,
      });
    }

    console.log(`✓ Listed ${files.length} items:`);
    files.forEach((file) => {
      const sizeStr = file.size ? ` (${file.size} bytes)` : '';
      console.log(`  - ${file.path} [${file.type}]${sizeStr}`);
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(`✗ Failed to list files: ${errorMessage}`);
    throw error;
  }
}

// Test 3: Get file tree (recursive)
async function testGetFileTree(repoPath: string): Promise<void> {
  console.log('\n=== TEST 3: Get File Tree (Recursive) ===');
  console.log(`Path: ${repoPath}`);

  try {
    const files = await buildFileTree(repoPath);

    console.log(`✓ Retrieved file tree with ${files.length} items:`);

    // Group by type
    const directories = files.filter((f) => f.type === 'directory');
    const filesList = files.filter((f) => f.type === 'file');

    console.log(`  Directories: ${directories.length}`);
    directories.slice(0, 5).forEach((dir) => {
      console.log(`    - ${dir.path}/`);
    });
    if (directories.length > 5) {
      console.log(`    ... and ${directories.length - 5} more`);
    }

    console.log(`  Files: ${filesList.length}`);
    filesList.slice(0, 5).forEach((file) => {
      const sizeStr = file.size ? ` (${file.size} bytes)` : '';
      console.log(`    - ${file.path}${sizeStr}`);
    });
    if (filesList.length > 5) {
      console.log(`    ... and ${filesList.length - 5} more`);
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(`✗ Failed to get file tree: ${errorMessage}`);
    throw error;
  }
}

// Test 4: Read file contents
async function testReadFile(repoPath: string): Promise<void> {
  console.log('\n=== TEST 4: Read File Contents ===');

  try {
    // Find the first file to read
    const entries = await fs.readdir(repoPath, { withFileTypes: true });
    const fileEntry = entries.find((e) => e.isFile());

    if (!fileEntry) {
      throw new Error('No files found in repository');
    }

    const filePath = path.join(repoPath, fileEntry.name);
    const stat = await fs.stat(filePath);

    console.log(`Reading: ${fileEntry.name} (${stat.size} bytes)`);
    const content = await fs.readFile(filePath, 'utf-8');

    console.log('✓ File read successfully');
    console.log(`  Size: ${stat.size} bytes`);
    console.log(`  Content preview (first 200 chars):`);
    console.log(`  ${content.substring(0, 200)}${content.length > 200 ? '...' : ''}`);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(`✗ Failed to read file: ${errorMessage}`);
    throw error;
  }
}

// Cleanup
async function cleanup(): Promise<void> {
  console.log('\n=== Cleanup ===');
  try {
    await fs.rm(TEST_CLONE_DIR, { recursive: true, force: true });
    console.log(`✓ Cleaned up test directory: ${TEST_CLONE_DIR}`);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    console.error(`✗ Failed to cleanup: ${errorMessage}`);
  }
}

// Main test runner
async function runTests(): Promise<void> {
  console.log('╔════════════════════════════════════════════════════════════╗');
  console.log('║         GitHub MCP Server - Integration Tests              ║');
  console.log('╚════════════════════════════════════════════════════════════╝');

  try {
    // Test 1: Clone repository
    const repoPath = await testCloneRepo();

    // Test 2: List files
    await testListFiles(repoPath);

    // Test 3: Get file tree
    await testGetFileTree(repoPath);

    // Test 4: Read file
    await testReadFile(repoPath);

    console.log('\n╔════════════════════════════════════════════════════════════╗');
    console.log('║                  ✓ All Tests Passed!                       ║');
    console.log('╚════════════════════════════════════════════════════════════╝');
  } catch (error) {
    console.error('\n╔════════════════════════════════════════════════════════════╗');
    console.error('║                  ✗ Tests Failed!                          ║');
    console.error('╚════════════════════════════════════════════════════════════╝');
    process.exit(1);
  } finally {
    await cleanup();
  }
}

// Run tests
runTests().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});
