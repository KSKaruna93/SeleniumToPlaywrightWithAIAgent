import { SeleniumRepoScanner } from './src/index.js';

async function run() {
  // The SeleniumRepoScanner constructor expects (agentConfig, registry, messageBus), but all are optional for test
  // so we can pass nothing for a default test instance
  // @ts-ignore
  const agent = new SeleniumRepoScanner();
  await agent.start();

  // Example public Selenium repo (Java):
  // https://github.com/SeleniumHQ/selenium
  const repoUrl = 'https://github.com/SeleniumHQ/selenium.git';
  const jobId = 'test-job-001';

  console.log('=== Running SeleniumRepoScanner against:', repoUrl);
  const result = await agent.handle({
    from: 'test',
    to: 'agent',
    task: 'scan',
    payload: { repoUrl, jobId },
  });

  if (result.success) {
    console.log('=== Migration Manifest Output ===');
    console.dir(result.data, { depth: 10, colors: true });
  } else {
    console.error('Scan failed:', result.error);
  }
}

run();
