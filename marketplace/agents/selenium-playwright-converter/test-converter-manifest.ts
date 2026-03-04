import { SeleniumPlaywrightConverter } from './src/index.js';
import fs from 'fs';

// Example manifest (would be produced by repo scanner)
const manifest = {
  repoUrl: "https://github.com/SeleniumHQ/selenium.git",
  scanDate: "2026-03-02T05:44:00.000Z",
  testFiles: [
    {
      path: "java/client/test/org/openqa/selenium/ChromeTest.java",
      framework: "selenium",
      testCount: 2,
      intent: "Tests Chrome browser automation using Selenium WebDriver."
    },
    {
      path: "java/client/test/org/openqa/selenium/FirefoxTest.java",
      framework: "selenium",
      testCount: 1,
      intent: "Validates Firefox browser automation scenarios."
    }
  ],
  summary: {
    totalFiles: 2,
    totalTests: 3,
    frameworks: ["selenium"]
  }
};

async function run() {
  // The converter agent may expect a specific interface, so adapt as needed
  // @ts-ignore
  const agent = new SeleniumPlaywrightConverter();
  await agent.start();

  console.log('=== Feeding manifest to Converter Agent ===');
  const result = await agent.handle({
    from: 'test',
    to: 'agent',
    task: 'convert',
    payload: { manifest },
  });

  if (result.success) {
    console.log('=== Generated Playwright Files ===');
    // Print file paths and a snippet of each file
    for (const file of result.data.convertedFiles) {
      console.log(`\n--- ${file.newPath} ---`);
      console.log(file.content.slice(0, 500));
      if (file.content.length > 500) console.log('...');
    }
  } else {
    console.error('Conversion failed:', result.error);
  }
}

run();
