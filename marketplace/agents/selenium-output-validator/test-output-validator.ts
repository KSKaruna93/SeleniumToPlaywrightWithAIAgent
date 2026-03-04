import { SeleniumOutputValidator } from './src/index.js';

// Example output from the converter (Phase 4)
const convertedFiles = [
  {
    originalPath: 'java/client/test/org/openqa/selenium/ChromeTest.java',
    newPath: 'java/client/test/org/openqa/selenium/ChromeTest.spec.ts',
    content: `import { test, expect } from '@playwright/test';

test('Chrome browser automation', async ({ page }) => {
  await page.goto('https://www.google.com');
  await page.fill('input[name="q"]', 'Selenium');
  await page.press('input[name="q"]', 'Enter');
  await expect(page).toHaveTitle(/Selenium/);
});
`,
    conversionNotes: [
      'Converted from Selenium to Playwright',
      'Original framework: selenium',
      'API accuracy verified: true',
    ],
  },
  {
    originalPath: 'java/client/test/org/openqa/selenium/FirefoxTest.java',
    newPath: 'java/client/test/org/openqa/selenium/FirefoxTest.spec.ts',
    content: `import { test, expect } from '@playwright/test';

test('Firefox browser automation', async ({ page }) => {
  await page.goto('https://www.mozilla.org');
  await expect(page).toHaveTitle(/Mozilla/);
});
`,
    conversionNotes: [
      'Converted from Selenium to Playwright',
      'Original framework: selenium',
      'API accuracy verified: true',
    ],
  },
  {
    originalPath: 'java/client/test/org/openqa/selenium/EmptyTest.java',
    newPath: 'java/client/test/org/openqa/selenium/EmptyTest.spec.ts',
    content: '',
    conversionNotes: [
      'Converted from Selenium to Playwright',
      'Original framework: selenium',
      'API accuracy verified: false',
    ],
  },
];

async function run() {
  // @ts-ignore
  const agent = new SeleniumOutputValidator();
  await agent.start();

  const jobId = 'test-job-002';
  console.log('=== Validating converted Playwright files ===');
  const result = await agent.handle({
    from: 'test',
    to: 'agent',
    task: 'validate',
    payload: { convertedFiles, jobId },
  });

  if (result.success) {
    console.log('=== Confidence Report ===');
    console.dir(result.data, { depth: 10, colors: true });
  } else {
    console.error('Validation failed:', result.error);
  }
}

run();
