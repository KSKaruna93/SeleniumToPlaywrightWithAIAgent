export const playwrightBestPractices = {
  locatorRules: [
    'Prefer page.getByRole(), getByLabel(), getByText() before CSS/XPath.',
    'Avoid using XPath unless absolutely required.',
    'Avoid brittle selectors like nth-child, indexes, or long DOM paths.',
    'Prefer data-testid or test-specific attributes when available.',
  ],
  assertionRules: [
    'Use Playwright\'s built-in expect() assertions.',
    'Avoid manual sleeps; rely on auto-waiting APIs.',
    'Use expect(locator).toBeVisible() instead of locating and checking visibility manually.',
  ],
  navigationRules: [
    'Always await page.goto().',
    'Avoid page.waitForTimeout(); prefer page.waitForLoadState() or locator.waitFor().',
    'Use page.waitForURL() to validate navigation instead of Thread.sleep or WebDriver waits.',
  ],
  interactionRules: [
    'Always prefix interactions with await: await locator.click(), await locator.fill().',
    'Use locator.click() instead of page.click() when possible.',
    'Prefer locator.fill() over typing character-by-character unless testing typing behavior.',
  ],
  testStructureRules: [
    'Use test.beforeEach() and test.afterEach() for setup/cleanup.',
    'Use fixtures to share browser/page context.',
    'Each test should be independent and not rely on previous test state.',
  ],
  migrationRules: [
    'Replace implicit waits in Selenium with auto-waiting in Playwright.',
    'Replace WebDriver findElement with Playwright locator() or getByRole().',
    'Replace Thread.sleep with proper Playwright waits.',
    'Avoid using Selenium PageFactory patterns; use Playwright Page Objects or plain functions.',
  ],
  fileStructureRules: [
    'Store Playwright tests under a \'tests\' or \'e2e\' folder.',
    'Separate helper utilities, fixtures, and page objects into their own directories.',
  ],
  browserRules: [
    'Prefer using the test runner fixtures instead of manually creating the browser.',
    'Avoid using global browser/page across tests.',
  ],
};
