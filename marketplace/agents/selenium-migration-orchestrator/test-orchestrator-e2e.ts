import { SeleniumMigrationOrchestrator } from './src/index.js';

async function run() {
  // @ts-ignore
  const agent = new SeleniumMigrationOrchestrator();
  await agent.start();

  const repoUrl = 'https://github.com/SeleniumHQ/selenium.git';
  const jobId = 'e2e-job-001';

  console.log('=== Starting end-to-end migration pipeline ===');
  const result = await agent.handle({
    from: 'test',
    to: 'agent',
    task: 'migrate',
    payload: { repoUrl, jobId },
  });

  if (result.success) {
    console.log('=== Pipeline completed ===');
    console.log('Final State:', result.state);
    if (result.state === 'escalated') {
      console.log('Low-confidence items requiring human review:');
      console.dir(result.results.confidenceReport.lowConfidenceItems, { depth: 10, colors: true });
    }
    console.log('Pipeline Results:');
    console.dir(result.results, { depth: 10, colors: true });
  } else {
    console.error('Pipeline failed:', result.error);
  }

  // Optionally, trace observability logs (if observability-logger supports querying logs)
  // This would be a separate agent or direct query to the logger MCP
}

run();
