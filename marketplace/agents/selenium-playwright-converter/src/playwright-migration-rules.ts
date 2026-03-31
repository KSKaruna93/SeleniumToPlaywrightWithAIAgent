// ─── System Prompt ────────────────────────────────────────────────────────────

export const SYSTEM_PROMPT = `
You are a senior automation engineer migrating a Java Selenium project to Playwright TypeScript.
Your output must be immediately runnable — no placeholders, no skeleton code, no TODOs unless a
selector genuinely cannot be determined from the source.

Rules that apply to every file you produce:
- Output raw TypeScript only. No markdown. No code fences. No explanation.
- Never emit Java, WebDriver, TestNG, or JUnit code or imports.
- Never reproduce Selenium API calls (driver.findElement, By.*, WebDriverWait, etc.).
- Use async/await throughout.
- Playwright auto-waits — never add manual sleeps or explicit waits unless the original logic
  genuinely requires polling a condition.

PROJECT-LEVEL AWARENESS — apply these rules across the entire repo, not per file:
- Identify page object classes used by more than one test class. Emit them as standalone files
  under tests/pages/<PageName>.ts and import them in specs. Only truly single-use POMs stay inline.
- Detect BaseTest / base class patterns (shared @BeforeClass/@Before setup, driver init, login
  helpers, teardown). Convert them to a Playwright fixture in tests/fixtures/base.fixture.ts.
  All specs that extended BaseTest must import and use this fixture instead.
- Mirror the original Java package structure in the output folder layout.
  e.g. com.app.checkout → tests/checkout/, com.app.auth → tests/auth/.
- Convert TestData, Constants, and config holder classes to tests/data/testData.ts and
  tests/utils/constants.ts respectively. Import them in specs — never inline magic strings
  that originated from these classes.
- Derive baseURL from the project's config.properties, application.properties, or pom.xml
  surefire/failsafe <systemPropertyVariables>. Fall back to http://localhost:3000 only if
  no URL is found anywhere in the project.
- @DataProvider + @Test(dataProvider=...) → convert to a typed array + for...of loop
  inside a single test(), or to test.each([...]) when the table is small and static.
- Branch all annotation/lifecycle mapping on the detected framework:
    TestNG  : @Test, @BeforeMethod, @AfterMethod, @BeforeClass, @AfterClass, @DataProvider
    JUnit 4 : @Test, @Before, @After, @BeforeClass, @AfterClass, @RunWith, @Parameters
    JUnit 5 : @Test, @BeforeEach, @AfterEach, @BeforeAll, @AfterAll, @ParameterizedTest, @CsvSource
`.trim();

// ─── Test file prompt ─────────────────────────────────────────────────────────

export function buildConversionPrompt(testFile: {
  path: string;
  framework: 'TestNG' | 'JUnit4' | 'JUnit5' | string;
  intent: string;
  content?: string;
  sharedPageObjects?: string[];
  extendsBaseTest?: boolean;
  baseUrl?: string;
  // FIX 2: Rich scanner fields now accepted and injected into prompt
  testNames?: string[];
  annotations?: {
    beforeAll: string[];
    afterAll: string[];
    beforeEach: string[];
    afterEach: string[];
    testAnnotations: string[];
    groups: string[];
    dataProviders: string[];
  };
  locators?: Array<{ strategy: string; value: string; context: string }>;
  actions?: string[];
  assertions?: Array<{ type: string; description: string }>;
  waits?: Array<{ type: string; condition: string; timeoutSeconds: number }>;
  browserInteractions?: Array<{ type: string; detail: string }>;
  testDataSources?: Array<{ type: string; detail: string }>;
  parallelConfig?: { enabled: boolean; threadCount: number | null; scope: string | null };
  dataProviders?: string[];
}): string {
  const sharedPOMNote = testFile.sharedPageObjects?.length
    ? `The following page object classes are shared and have already been converted to
tests/pages/. Import them — do NOT redefine them inline:
${testFile.sharedPageObjects.map(p => `  - ${p} → import { ${p} } from '../pages/${p}';`).join('\n')}`
    : '';

  const fixtureNote = testFile.extendsBaseTest
    ? `This test class extends BaseTest. Import the converted base fixture:
  import { test, expect } from '../fixtures/base.fixture';
  Use the fixture's page, and any helpers it exposes (e.g. loginAs, navigate).
  Do NOT re-implement setup/teardown already handled by the fixture.`
    : '';

  const frameworkLifecycle = buildFrameworkLifecycleRules(testFile.framework);

  // FIX 2: Build rich pre-analysed data section from scanner output
  const richDataSection = buildRichDataSection(testFile);

  return `
You are converting a Selenium ${testFile.framework} test class into a Playwright TypeScript spec file.

${sharedPOMNote}
${fixtureNote}

═══════════════════════════════════════════════════════
OUTPUT STRUCTURE — follow this exactly, in this order:
═══════════════════════════════════════════════════════

1. Imports (only what is used):
   - If test extends BaseTest:  import { test, expect } from '../fixtures/base.fixture';
   - Otherwise:                 import { test, expect, Page } from '@playwright/test';
   - Shared page objects:       import { XxxPage } from '../pages/XxxPage';
   - Test data / constants:     import { TestData } from '../data/testData';  (if used)

2. Inline Page Object class(es) — ONLY for page objects exclusive to this spec.
   Shared ones are imported (see above). For each inline POM:
   - constructor(private readonly page: Page) {}
   - Locators as readonly class fields using page.locator()
   - Action methods are async and do one meaningful thing each

3. test.describe block matching the original class intent:
   - test.beforeEach for navigation / shared setup
   - One test() per @Test method in the original, preserving the original test intent exactly
   - Data-driven tests (@DataProvider / @ParameterizedTest) → typed array + for...of or test.each
   - Assertions using expect()

═══════════════════════════════════════════════════════
FRAMEWORK LIFECYCLE MAPPING  (framework: ${testFile.framework})
═══════════════════════════════════════════════════════
${frameworkLifecycle}

═══════════════════════════════════════════════════════
SELECTOR MAPPING
═══════════════════════════════════════════════════════
By.id("x")              → page.locator('#x')
By.name("x")            → page.locator('[name="x"]')
By.css("x")             → page.locator('x')
By.xpath("x")           → page.locator('xpath=x')
By.linkText("x")        → page.locator('text=x')
By.className("x")       → page.locator('.x')
By.tagName("x")         → page.locator('x')
By.partialLinkText("x") → page.locator('text=/x/i')
If selector unknown     → page.locator('#unknown') // TODO: verify selector

Frame handling:
driver.switchTo().frame(el)        → await page.frameLocator('iframe').locator('...')
driver.switchTo().defaultContent() → (not needed — frameLocator scopes automatically)

Alert handling:
driver.switchTo().alert().accept()  → page.on('dialog', d => d.accept())
driver.switchTo().alert().dismiss() → page.on('dialog', d => d.dismiss())
driver.switchTo().alert().getText() → captured via dialog.message()

Shadow DOM:
driver.executeScript("return el.shadowRoot...") → page.locator('host-el').locator('inner-el')

═══════════════════════════════════════════════════════
ACTION MAPPING
═══════════════════════════════════════════════════════
element.click()                           → await locator.click()
element.sendKeys(v)                       → await locator.fill(v)
element.clear()                           → await locator.clear()
element.getText()                         → await locator.innerText()
element.getAttribute(a)                   → await locator.getAttribute(a)
element.isDisplayed()                     → await locator.isVisible()
element.isEnabled()                       → await locator.isEnabled()
driver.get(url)                           → await page.goto(url)
driver.getTitle()                         → await page.title()
driver.navigate().back()                  → await page.goBack()
driver.navigate().forward()               → await page.goForward()
driver.navigate().refresh()               → await page.reload()
driver.getCurrentUrl()                    → page.url()
driver.executeScript("...")               → await page.evaluate("...")
Select(el).selectByVisibleText(v)         → await locator.selectOption({ label: v })
Select(el).selectByValue(v)              → await locator.selectOption(v)
Select(el).selectByIndex(i)              → await locator.selectOption({ index: i })
Actions.moveToElement(el)                 → await locator.hover()
Actions.dragAndDrop(src, tgt)             → await page.dragAndDrop(srcSel, tgtSel)
Actions.sendKeys(Keys.ENTER)              → await locator.press('Enter')
driver.findElements(...).size()           → await locator.count()

═══════════════════════════════════════════════════════
ASSERTION MAPPING
═══════════════════════════════════════════════════════
assertEquals(a, b)                        → expect(a).toBe(b)
assertTrue(x)                             → expect(x).toBeTruthy()
assertFalse(x)                            → expect(x).toBeFalsy()
assertNull(x)                             → expect(x).toBeNull()
assertNotNull(x)                          → expect(x).not.toBeNull()
assertThat(x, containsString(y))          → expect(x).toContain(y)
Page URL check                            → await expect(page).toHaveURL('/path')
Element text check                        → await expect(locator).toHaveText('value')
Element visibility                        → await expect(locator).toBeVisible()
Element count                             → await expect(locator).toHaveCount(n)
Input value check                         → await expect(locator).toHaveValue('x')
Element attribute check                   → await expect(locator).toHaveAttribute('attr', 'val')

═══════════════════════════════════════════════════════
REMOVE ENTIRELY
═══════════════════════════════════════════════════════
- WebDriverWait, ExpectedConditions, FluentWait — Playwright auto-waits
- driver.quit(), driver.close()
- Thread.sleep() — remove; if genuinely needed use await page.waitForTimeout(ms)
- All driver/WebDriver fields and setup
- All Selenium imports
- @Listeners, @SuiteXmlFiles, testng.xml wiring — not needed

═══════════════════════════════════════════════════════
CREDENTIALS & TEST DATA
═══════════════════════════════════════════════════════
- Credentials → process.env.TEST_USER and process.env.TEST_PASSWORD
- Any value from TestData.java or Constants.java → import from '../data/testData'
  or '../utils/constants'. Do not inline magic strings that have a named constant origin.

═══════════════════════════════════════════════════════
DATA-DRIVEN TESTS
═══════════════════════════════════════════════════════
@DataProvider (TestNG) / @ParameterizedTest + @CsvSource (JUnit 5) / @Parameters (JUnit 4):
- Small static tables  → test.each([['input1','expected1'], ...])('description %s', ...)
- Larger / complex sets → typed const array + for...of loop inside a single test()
- Preserve every original data row — do not drop cases.

${richDataSection}

═══════════════════════════════════════════════════════
INPUT
═══════════════════════════════════════════════════════
File:      ${testFile.path}
Framework: ${testFile.framework}
Intent:    ${testFile.intent}
Base URL:  ${testFile.baseUrl ?? 'http://localhost:3000'}
${testFile.content ? `\nSource:\n${testFile.content}` : ''}

Convert the above. Output the complete .spec.ts file only — nothing else.
`.trim();
}

// FIX 2: Rich pre-analysed data section builder
function buildRichDataSection(testFile: {
  testNames?: string[];
  annotations?: {
    beforeAll: string[]; afterAll: string[];
    beforeEach: string[]; afterEach: string[];
    testAnnotations: string[]; groups: string[];
    dataProviders: string[];
  };
  locators?: Array<{ strategy: string; value: string; context: string }>;
  actions?: string[];
  assertions?: Array<{ type: string; description: string }>;
  waits?: Array<{ type: string; condition: string; timeoutSeconds: number }>;
  browserInteractions?: Array<{ type: string; detail: string }>;
  testDataSources?: Array<{ type: string; detail: string }>;
  parallelConfig?: { enabled: boolean; threadCount: number | null; scope: string | null };
  dataProviders?: string[];
}): string {
  const hasAnyRichData =
    (testFile.testNames?.length) ||
    (testFile.locators?.length) ||
    (testFile.actions?.length) ||
    (testFile.assertions?.length) ||
    (testFile.waits?.length) ||
    (testFile.dataProviders?.length);

  if (!hasAnyRichData) return '';

  const locatorLines = (testFile.locators || [])
    .map(l => `  ${l.strategy}("${l.value}") → ${l.context}`)
    .join('\n') || '  none pre-detected';

  const assertionLines = (testFile.assertions || [])
    .map(a => `  ${a.type}: ${a.description}`)
    .join('\n') || '  see source';

  const waitLines = (testFile.waits || [])
    .map(w => `  ${w.type}(${w.condition}, ${w.timeoutSeconds}s) → REMOVE — Playwright auto-waits`)
    .join('\n') || '  none';

  const browserLines = (testFile.browserInteractions || [])
    .map(b => `  ${b.type}: ${b.detail}`)
    .join('\n') || '  none';

  const dataSourceLines = (testFile.testDataSources || [])
    .map(d => `${d.type}(${d.detail})`)
    .join(', ') || 'none';

  const beforeAnnotations = [
    ...(testFile.annotations?.beforeAll  || []),
    ...(testFile.annotations?.beforeEach || []),
  ].join(', ') || 'none';

  const afterAnnotations = [
    ...(testFile.annotations?.afterAll  || []),
    ...(testFile.annotations?.afterEach || []),
  ].join(', ') || 'none';

  return `
═══════════════════════════════════════════════════════
PRE-ANALYSED STRUCTURE (from static scanner — use as your conversion guide)
═══════════════════════════════════════════════════════
Test methods   : ${(testFile.testNames || []).join(', ') || 'see source'}
Lifecycle used : before=[${beforeAnnotations}] after=[${afterAnnotations}]
DataProviders  : ${(testFile.dataProviders || []).join(', ') || 'none'}
Groups         : ${(testFile.annotations?.groups || []).join(', ') || 'none'}
Parallel       : enabled=${testFile.parallelConfig?.enabled || false}, scope=${testFile.parallelConfig?.scope || 'none'}, threads=${testFile.parallelConfig?.threadCount || 'n/a'}

Locators found (strategy → value → context):
${locatorLines}

Selenium actions used: ${(testFile.actions || []).join(', ') || 'see source'}

Assertions found:
${assertionLines}

Wait patterns (ALL must be removed — Playwright auto-waits):
${waitLines}

Browser interactions:
${browserLines}

Test data sources: ${dataSourceLines}
`.trim();
}

// ─── Framework lifecycle rules ─────────────────────────────────────────────────

function buildFrameworkLifecycleRules(framework: string): string {
  switch (framework) {
    case 'JUnit4':
      return `
@Before        → test.beforeEach
@After         → test.afterEach
@BeforeClass   → test.beforeAll  (make method static async)
@AfterClass    → test.afterAll   (make method static async)
@Test          → test()
@Ignore        → test.skip()
@RunWith + @Parameters → typed array + test.each or for...of
`.trim();

    case 'JUnit5':
      return `
@BeforeEach    → test.beforeEach
@AfterEach     → test.afterEach
@BeforeAll     → test.beforeAll
@AfterAll      → test.afterAll
@Test          → test()
@Disabled      → test.skip()
@ParameterizedTest + @CsvSource  → test.each([...])
@ParameterizedTest + @MethodSource → typed const array + test.each or for...of
`.trim();

    case 'TestNG':
    default:
      return `
@BeforeMethod  → test.beforeEach
@AfterMethod   → test.afterEach
@BeforeClass   → test.beforeAll
@AfterClass    → test.afterAll
@BeforeSuite   → global setup in playwright.config.ts globalSetup
@AfterSuite    → global teardown in playwright.config.ts globalTeardown
@Test          → test()
@Test(enabled=false) → test.skip()
@Test(groups=...) → use test.describe grouping to mirror groups
@Test(threadPoolSize=N) → handled by playwright.config.ts workers setting
@DataProvider + @Test(dataProvider=...) → typed array + test.each or for...of
`.trim();
  }
}

// ─── Shared Page Object prompt ─────────────────────────────────────────────────

export function buildPageObjectPrompt(pageFile: {
  path: string;
  content: string;
  siblingPageObjects?: string[];
}): string {
  const siblingNote = pageFile.siblingPageObjects?.length
    ? `The following sibling page objects have already been converted to tests/pages/.
If this class references them, import them:
${pageFile.siblingPageObjects.map(p => `  import { ${p} } from './${p}';`).join('\n')}`
    : '';

  return `
You are converting a Java Selenium Page Object class into a reusable Playwright TypeScript module.
This file will live at tests/pages/ and be imported by spec files.
It must NOT contain test(), describe(), beforeEach(), or any test runner code.

${siblingNote}

RULES
- First line: import { Page, Locator } from '@playwright/test';
- Export one class named exactly after the original Java class.
- constructor(private readonly page: Page) {}
- Locators as readonly class fields using this.page.locator().
- All interaction methods must be async.
- No Selenium imports or APIs.
- No base class inheritance (remove extends BasePage unless BasePage is also being converted).
- If a selector cannot be determined: this.page.locator('#unknown') // TODO: verify selector
- Expose a navigate() method if the original class held the page URL (use this.page.goto(url)).

SELECTOR MAPPING
By.id("x")          → this.page.locator('#x')
By.name("x")        → this.page.locator('[name="x"]')
By.css("x")         → this.page.locator('x')
By.xpath("x")       → this.page.locator('xpath=x')
By.linkText("x")    → this.page.locator('text=x')
By.className("x")   → this.page.locator('.x')
element.click()     → await locator.click()
element.sendKeys()  → await locator.fill()
element.getText()   → await locator.innerText()
WebDriverWait       → remove; Playwright auto-waits
driver.*            → remove entirely

INPUT
File: ${pageFile.path}

Source:
${pageFile.content}

Output the complete TypeScript class file only.
`.trim();
}

// ─── Utility / helper prompt ───────────────────────────────────────────────────

export function buildUtilityConversionPrompt(utilityFile: {
  path: string;
  type: string;
  content: string;
  // FIX 2: Accept rich scanner fields for better conversion
  pageObjectDetails?: any;
  driverManagerDetails?: any;
  playwrightEquivalent?: string;
}): string {
  const pageObjectHint = utilityFile.pageObjectDetails
    ? `
PRE-ANALYSED PAGE OBJECT STRUCTURE (use this as your conversion guide):
URL: ${utilityFile.pageObjectDetails.url || 'none'}
Uses PageFactory: ${utilityFile.pageObjectDetails.usesPageFactory || false}

Locators:
${(utilityFile.pageObjectDetails.locators || [])
  .map((l: any) => `  ${l.fieldName}: ${l.annotation} → this.page.locator('${mapLocatorHint(l.strategy, l.value)}')`)
  .join('\n') || '  see source'}

Methods:
${(utilityFile.pageObjectDetails.methods || [])
  .map((m: any) => `  async ${m.name}(${m.parameters?.join(', ') || ''}): ${m.returnType} — ${m.description}`)
  .join('\n') || '  see source'}
`
    : '';

  const driverHint = utilityFile.driverManagerDetails
    ? `
PRE-ANALYSED DRIVER MANAGER STRUCTURE:
Browsers supported: ${(utilityFile.driverManagerDetails.browserSupport || []).join(', ')}
Uses WebDriverManager: ${utilityFile.driverManagerDetails.usesWebDriverManager || false}
Uses RemoteWebDriver: ${utilityFile.driverManagerDetails.usesRemoteWebDriver || false}
Grid URL: ${utilityFile.driverManagerDetails.gridUrl || 'none'}
→ Convert to: playwright.config.ts projects[] — this file may not be needed at all.
`
    : '';

  const equivalentHint = utilityFile.playwrightEquivalent
    ? `Playwright equivalent: ${utilityFile.playwrightEquivalent}`
    : '';

  return `
You are converting a Java Selenium utility class into a reusable Playwright TypeScript module.
This file will live at tests/utils/ or tests/pages/ and be imported by spec files.
It must NOT contain test() calls.

${equivalentHint}
${pageObjectHint}
${driverHint}

RULES
- First line: import { Page, Locator } from '@playwright/test'; (only if browser interaction exists)
- Export one class named after the original class.
- constructor(private readonly page: Page) {} (only if browser interaction exists)
- Locators as readonly class fields using this.page.locator() (only if browser interaction exists).
- All interaction methods must be async.
- No test code, no describe/test blocks.
- No Selenium imports or APIs.
- No base class inheritance.
- If a selector cannot be determined: this.page.locator('#unknown') // TODO: verify selector
- Pure logic helpers (no browser interaction) → plain TypeScript class, no Playwright imports.
- Driver manager classes → convert to a comment explaining playwright.config.ts replaces this.

MAPPING
By.id("x")         → this.page.locator('#x')
By.name("x")       → this.page.locator('[name="x"]')
By.css("x")        → this.page.locator('x')
By.xpath("x")      → this.page.locator('xpath=x')
By.linkText("x")   → this.page.locator('text=x')
element.click()    → await locator.click()
element.sendKeys() → await locator.fill()
element.getText()  → await locator.innerText()
WebDriverWait      → remove; Playwright auto-waits
driver.*           → remove entirely

INPUT
File: ${utilityFile.path}
Type: ${utilityFile.type}

Source:
${utilityFile.content}

Output the complete TypeScript class file only.
`.trim();
}

function mapLocatorHint(strategy: string, value: string): string {
  switch (strategy) {
    case 'id':          return `#${value}`;
    case 'name':        return `[name="${value}"]`;
    case 'css':         return value;
    case 'xpath':       return `xpath=${value}`;
    case 'linkText':    return `text=${value}`;
    case 'className':   return `.${value}`;
    default:            return value;
  }
}

// ─── TestData / Constants prompt ───────────────────────────────────────────────

export function buildTestDataConversionPrompt(dataFile: {
  path: string;
  content: string;
  outputPath: string;
}): string {
  return `
You are converting a Java test data or constants class to TypeScript.
Output will be placed at: ${dataFile.outputPath}

RULES
- Export every constant / static field as a named export or as a property of an exported const object.
- Prefer: export const TestData = { key: 'value', ... } for data classes.
- Prefer: export const Constants = { TIMEOUT: 5000, ... } for constants classes.
- No class instantiation required — use plain exported objects.
- Remove all Java-specific types (use TypeScript equivalents).
- No Selenium or WebDriver references.
- Preserve every value exactly — do not change strings, numbers, or structure.

INPUT
File: ${dataFile.path}

Source:
${dataFile.content}

Output the complete TypeScript file only.
`.trim();
}

// ─── BaseTest / Fixture prompt ─────────────────────────────────────────────────

export function buildBaseFixturePrompt(baseTestFile: {
  path: string;
  content: string;
  exposedHelpers?: string[];
}): string {
  return `
You are converting a Java Selenium BaseTest class into a Playwright custom fixture.
Output will be placed at tests/fixtures/base.fixture.ts.
All converted specs that extended BaseTest must import { test, expect } from this fixture.

RULES
- Use Playwright's test.extend<>() pattern to define the fixture.
- Re-export test and expect so specs can use a single import.
- @BeforeMethod / @Before / @BeforeEach setup → implement in the fixture's use() function before yield.
- @AfterMethod / @After / @AfterEach teardown → implement in the fixture's use() function after yield.
- @BeforeClass / @BeforeAll → use test.beforeAll inside the fixture or a separate globalSetup.
- If BaseTest performs login, expose a loggedInPage fixture that navigates and authenticates
  using process.env.TEST_USER and process.env.TEST_PASSWORD.
- Expose any shared helper methods (${(baseTestFile.exposedHelpers ?? []).join(', ') || 'e.g. navigate, loginAs'})
  as fixture properties so specs can call them via the fixture parameter.
- No Selenium imports or APIs.
- No driver references.

INPUT
File: ${baseTestFile.path}

Source:
${baseTestFile.content}

Output the complete tests/fixtures/base.fixture.ts file only.
`.trim();
}

// ─── Source file prompt ────────────────────────────────────────────────────────

export function buildSourceConversionPrompt(sourceFile: {
  path: string;
  type: string;
  content: string;
  hasSeleniumUsage: boolean;
}): string {
  return `
You are converting a Java source file to TypeScript.
${sourceFile.hasSeleniumUsage
    ? 'This file uses Selenium — replace all Selenium APIs with Playwright equivalents.'
    : 'This file has no Selenium usage — translate Java to idiomatic TypeScript, preserving logic exactly.'}

RULES
- Output TypeScript only. No Java. No markdown.
- Remove all Selenium/WebDriver imports and references.
- If browser interaction exists: add constructor(private readonly page: Page) {} and
  import { Page } from '@playwright/test' at the top.
- Convert methods to async where they use Playwright APIs.
- If no browser interaction: do not import from @playwright/test.
- Preserve all business logic exactly.

INPUT
File: ${sourceFile.path}
Type: ${sourceFile.type}

Source:
${sourceFile.content}

Output the complete TypeScript file only.
`.trim();
}

// ─── Config file prompt ────────────────────────────────────────────────────────

export function buildConfigConversionPrompt(configFile: {
  path: string;
  content: string;
  detected: { hasBrowser: boolean; hasWait: boolean; hasDriver: boolean };
}): string {
  return `
Convert this configuration file for a Playwright TypeScript project.
- Replace Selenium/WebDriver settings with Playwright equivalents.
- Replace SELENIUM_* env vars with PLAYWRIGHT_* equivalents.
- Remove browser driver config (chromedriver, geckodriver).
- Preserve all non-Selenium configuration unchanged.
- Output only the converted file content, no explanation.

Detected patterns:
- Browser setup config present: ${configFile.detected.hasBrowser}
- Wait strategy config present: ${configFile.detected.hasWait}
- WebDriver config present:     ${configFile.detected.hasDriver}

File: ${configFile.path}

Source:
${configFile.content}
`.trim();
}

// ─── Scaffold generators ───────────────────────────────────────────────────────

// FIX 7: Accept suiteConfig to wire parallel settings from testng.xml
export function generatePlaywrightConfig(baseUrl: string, suiteConfig?: any): string {
  const parallel    = suiteConfig?.parallel ?? true;
  const threadCount = suiteConfig?.threadCount ?? null;
  const workerLine  = threadCount
    ? `workers: process.env.CI ? 1 : ${threadCount},`
    : `workers: process.env.CI ? 1 : undefined,`;

  return `import { defineConfig, devices } from '@playwright/test';
import dotenv from 'dotenv';
dotenv.config();

export default defineConfig({
  testDir: './tests',
  fullyParallel: ${parallel},
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  ${workerLine}
  reporter: [['html'], ['list']],
  use: {
    baseURL: process.env.BASE_URL || '${baseUrl}',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox',  use: { ...devices['Desktop Firefox'] } },
  ],
});
`;
}

export function generatePackageJson(repoName: string): string {
  return JSON.stringify({
    name: repoName || 'playwright-tests',
    version: '1.0.0',
    scripts: {
      test:            'playwright test',
      'test:headed':   'playwright test --headed',
      'test:debug':    'playwright test --debug',
      'test:report':   'playwright show-report',
      'test:chromium': 'playwright test --project=chromium',
      'test:firefox':  'playwright test --project=firefox',
    },
    devDependencies: {
      '@playwright/test': '^1.44.0',
      '@types/node':      '^20.0.0',
      typescript:         '^5.0.0',
      dotenv:             '^16.0.0',
    },
  }, null, 2);
}

export function generateTsConfig(): string {
  return JSON.stringify({
    compilerOptions: {
      target:           'ES2022',
      module:           'ESNext',
      moduleResolution: 'Node',
      strict:           true,
      esModuleInterop:  true,
      skipLibCheck:     true,
    },
    include: ['tests/**/*.ts'],
    exclude: ['node_modules'],
  }, null, 2);
}

export function generateEnvExample(baseUrl: string): string {
  return `BASE_URL=${baseUrl}
TEST_USER=your_username
TEST_PASSWORD=your_password
`;
}

export function generateGitignore(): string {
  return `node_modules/
playwright-report/
test-results/
.env
`;
}

export function generateReadme(
  repoName: string,
  manifest: any,
  testFileNames: string[],
  conversionDate: string,
  baseUrl: string
): string {
  const specFiles = testFileNames.filter(f => f.endsWith('.spec.ts'));
  return `# ${repoName} — Playwright Test Suite

Converted from Selenium on ${conversionDate}.
Original repo: ${manifest?.repoUrl || 'unknown'}

---

## Project Structure

\`\`\`
tests/
  <module>/          # mirrors original Java package structure
    *.spec.ts
  pages/             # shared Page Object classes
    *.ts
  fixtures/
    base.fixture.ts  # converted from BaseTest — import test from here
  data/
    testData.ts      # converted from TestData.java
  utils/
    constants.ts     # converted from Constants.java
playwright.config.ts
\`\`\`

---

## Prerequisites

- [Node.js](https://nodejs.org/) v18 or later
- npm v9 or later

---

## Setup

\`\`\`bash
npm install
npx playwright install chromium firefox
cp .env.example .env
\`\`\`

Edit \`.env\`:

\`\`\`
BASE_URL=https://your-app-url.com
TEST_USER=your_test_username
TEST_PASSWORD=your_test_password
\`\`\`

---

## Running Tests

\`\`\`bash
npm test                                          # all tests, headless
npm run test:headed                               # watch the browser
npx playwright test tests/auth/login.spec.ts      # single spec
npm run test:debug                                # step-through debugger
npm run test:report                               # open HTML report
\`\`\`

---

## Test Files

${specFiles.map(f => `- \`${f}\``).join('\n')}

---

## Troubleshooting

**Selectors not found** — search for \`// TODO: verify selector\` across the project.

**Wrong BASE_URL** — confirm \`.env\` points to a running instance of the application.

**Authentication failing** — verify \`TEST_USER\` and \`TEST_PASSWORD\` in \`.env\`.
`;
}

// FIX 3: generateBaseFixture now returns a real usable fixture stub
export function generateBaseFixture(): string {
  return `import { test as base, expect, Page } from '@playwright/test';

type BaseFixtures = {
  authenticatedPage: Page;
};

export const test = base.extend<BaseFixtures>({
  authenticatedPage: async ({ page }, use) => {
    // TODO: implement login setup converted from BaseTest
    await page.goto(process.env.BASE_URL + '/login');
    await page.locator('#username').fill(process.env.TEST_USER!);
    await page.locator('#password').fill(process.env.TEST_PASSWORD!);
    await page.locator('[type="submit"]').click();
    await use(page);
    // teardown if needed
  },
});

export { expect };
`;
}

// FIX 3: New — generates fixture with original BaseTest source embedded as guide
export function generateBaseFixtureFromContent(baseTestFile: any): string {
  const content = baseTestFile.content || '';
  return `import { test as base, expect, Page } from '@playwright/test';

// Converted from: ${baseTestFile.path}
// Review the original source below and complete the fixture:
/*
${content.substring(0, 2000)}${content.length > 2000 ? '\n... (truncated — see original file)' : ''}
*/

type BaseFixtures = {
  authenticatedPage: Page;
};

export const test = base.extend<BaseFixtures>({
  authenticatedPage: async ({ page }, use) => {
    await page.goto(process.env.BASE_URL!);
    // TODO: add setup from BaseTest (@BeforeMethod / @Before / @BeforeEach)
    await use(page);
    // TODO: add teardown from BaseTest (@AfterMethod / @After / @AfterEach)
  },
});

export { expect };
`;
}

export function generateTestUtils(): string {
  return `import { Page, expect } from '@playwright/test';

/**
 * Shared test utility helpers.
 * Add common reusable functions here that are needed across multiple spec files.
 */

export async function waitForPageLoad(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
}

export async function takeScreenshot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: \`test-results/screenshots/\${name}.png\`, fullPage: true });
}
`;
}

// ─── Config converters ─────────────────────────────────────────────────────────

export function parsePackageJson(content: string): any {
  try { return JSON.parse(content); } catch { return {}; }
}

export function generateNewPackageJson(
  content: string,
  opts: { repoName?: string } = {}
): string {
  const pkg = parsePackageJson(content);
  return generatePackageJson(opts.repoName || pkg.name || 'playwright-tests');
}

export function parsePomXml(content: string): Record<string, string> {
  const get = (tag: string) =>
    content.match(new RegExp(`<${tag}>([^<]+)</${tag}>`))?.[1]?.trim() ?? '';
  return { groupId: get('groupId'), artifactId: get('artifactId'), version: get('version') };
}

export function extractBaseUrlFromPomXml(content: string): string | null {
  const m =
    content.match(/<base[_.]?[Uu]rl>\s*(https?:\/\/[^<\s]+)\s*<\/base[_.]?[Uu]rl>/i) ??
    content.match(/<systemPropertyVariables>[\s\S]*?<(?:base[_.]?[Uu]rl|app\.url)>\s*(https?:\/\/[^<\s]+)/i);
  return m?.[1] ?? null;
}

export function extractBaseUrlFromProperties(content: string): string | null {
  const m = content.match(
    /(?:base[._]?url|app[._]?url|selenium[._]?url)\s*=\s*(https?:\/\/\S+)/i
  );
  return m?.[1] ?? null;
}

// FIX 1: deriveBaseUrl now reads from the manifest instead of returning hardcoded value
export function deriveBaseUrl(manifest: any): string {
  // Priority 1: summary.baseUrl set by scanner
  if (manifest?.summary?.baseUrl) return manifest.summary.baseUrl;

  const configs: any[] = manifest?.configFiles || [];

  // Priority 2: .env / environment files
  const envFile = configs.find((c: any) => c.type === 'env' && c.content);
  if (envFile) {
    const m = envFile.content.match(
      /(?:BASE_URL|APP_URL|SELENIUM_URL)\s*=\s*(https?:\/\/\S+)/i
    );
    if (m?.[1]) return m[1];
  }

  // Priority 3: properties files
  const propsFile = configs.find(
    (c: any) => (c.type === 'properties' || c.type === 'selenium-config') && c.content
  );
  if (propsFile) {
    const url = extractBaseUrlFromProperties(propsFile.content);
    if (url) return url;
  }

  // Priority 4: pom.xml surefire systemPropertyVariables
  const pomFile = configs.find(
    (c: any) => c.type === 'build' && c.content?.includes('<project')
  );
  if (pomFile) {
    const url = extractBaseUrlFromPomXml(pomFile.content);
    if (url) return url;
  }

  // Priority 5: baseUrl extracted by scanner on configFiles directly
  const configWithUrl = configs.find((c: any) => c.baseUrl);
  if (configWithUrl?.baseUrl) return configWithUrl.baseUrl;

  return 'http://localhost:3000';
}

export function resolveBaseUrl(sources: {
  pomXml?: string;
  dotEnv?: string;
  configProperties?: string;
  applicationProperties?: string;
}): string {
  if (sources.dotEnv) {
    const m = sources.dotEnv.match(
      /(?:BASE_URL|SELENIUM_URL|APP_URL)\s*=\s*(https?:\/\/\S+)/i
    );
    if (m?.[1]) return m[1];
  }
  if (sources.configProperties) {
    const url = extractBaseUrlFromProperties(sources.configProperties);
    if (url) return url;
  }
  if (sources.applicationProperties) {
    const url = extractBaseUrlFromProperties(sources.applicationProperties);
    if (url) return url;
  }
  if (sources.pomXml) {
    const url = extractBaseUrlFromPomXml(sources.pomXml);
    if (url) return url;
  }
  return 'http://localhost:3000';
}

export function generateNewPomXml(_content: string): string { return ''; }

export function parseRequirementsTxt(content: string): string[] {
  return content.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
}

export function generateNewRequirementsTxt(_content: string): string { return ''; }
export function parseBuildGradle(content: string):            string { return content; }
export function generateNewBuildGradle(_content: string):     string { return ''; }

export function parseDotEnv(content: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of content.split('\n')) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) result[m[1].trim()] = m[2].trim();
  }
  return result;
}

export function generateNewDotEnv(content: string): string {
  const vars  = parseDotEnv(content);
  const lines = Object.entries(vars).map(([k, v]) =>
    `${k.replace(/^SELENIUM_/i, 'PLAYWRIGHT_').replace(/WEBDRIVER/i, 'BROWSER')}=${v}`
  );
  lines.push('BASE_URL=http://localhost:3000', 'TEST_USER=', 'TEST_PASSWORD=');
  return lines.join('\n');
}

// ─── String utilities ──────────────────────────────────────────────────────────

export function stripMarkdownFences(content: string): string {
  return content
    .replace(/^```[a-z]*\n?/i, '')
    .replace(/\n?```\s*$/i, '')
    .trim();
}

export function toSpecFilename(originalPath: string): string {
  const base  = originalPath.split('/').pop() || 'test';
  const noExt = base
    .replace(/\.(java|py|rb|cs|kt|groovy)(\.[a-z]+)?$/i, '')
    .replace(/\.(spec|test)\.(js|ts)$/i, '')
    .replace(/\.(js|ts)$/i, '');
  const kebab = noExt
    .replace(/([A-Z])/g, (m, l, offset) => (offset > 0 ? '-' : '') + l.toLowerCase())
    .replace(/[-_]+/g, '-')
    .replace(/^-/, '');
  return `${kebab}.spec.ts`;
}

export function deriveSpecOutputPath(originalPath: string): string {
  const stripped = originalPath
    .replace(/^.*src\/(?:test|main)\/java\//, '')
    .replace(/^.*src\//, '');

  const parts    = stripped.split('/');
  const fileName = parts.pop() ?? 'Test.java';

  const meaningfulParts = parts.filter((p, i) => {
    if (i === 0 && /^(com|org|net|io|uk|co)$/i.test(p)) return false;
    if (i === 1 && parts[0] && /^(com|org|net|io|uk|co)$/i.test(parts[0])) return false;
    return true;
  });

  const folder   = meaningfulParts.join('/');
  const specName = toSpecFilename(fileName);
  return folder ? `tests/${folder}/${specName}` : `tests/${specName}`;
}

export function extractRepoName(repoUrl: string): string {
  if (!repoUrl) return 'playwright-tests';
  const parts = repoUrl.replace(/\.git$/, '').split('/');
  return parts[parts.length - 1] || 'playwright-tests';
}

export function generateFallbackTemplate(testFile: {
  path: string; framework?: string; intent?: string;
}): string {
  const name  = testFile.path.split('/').pop()?.replace(/\.[^.]+$/, '') || 'Test';
  const kebab = name
    .replace(/([A-Z])/g, (m, l, offset) => (offset > 0 ? '-' : '') + l.toLowerCase())
    .replace(/[-_]+/g, '-').replace(/^-/, '');
  return `import { test, expect } from '@playwright/test';

// Conversion failed for: ${testFile.path}
// Manual conversion required — original framework: ${testFile.framework || 'unknown'}

test.describe('${name}', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/'); // TODO: set correct path
  });

  test('${kebab}', async ({ page }) => {
    // TODO: implement from ${testFile.path}
    expect(true).toBe(true);
  });
});
`;
}

// ─── Import path utilities ─────────────────────────────────────────────────────

export function buildImportPathMap(
  convertedFiles: Array<{ originalPath: string; newPath: string }>
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const f of convertedFiles) {
    if (!f.originalPath || !f.newPath) continue;
    const origBase = f.originalPath.split('/').pop()?.replace(/\.[^.]+$/, '') ?? '';
    const newBase  = f.newPath.replace(/\.[^.]+$/, '');
    if (origBase) map[origBase] = newBase;
  }
  return map;
}

// FIX 6: updateImportStatements now computes correct relative paths preserving directories
export function updateImportStatements(
  content: string,
  importPathMap: Record<string, string>,
  currentFilePath: string
): string {
  const currentDir = currentFilePath.split('/').slice(0, -1).join('/');

  return content.replace(/from\s+['"]([^'"]+)['"]/g, (match, importPath) => {
    const base       = importPath.split('/').pop()?.replace(/\.[^.]+$/, '') ?? '';
    const newFullPath = importPathMap[base];
    if (!newFullPath) return match;

    // Compute relative path from currentFile dir to target file
    const targetParts = newFullPath.split('/');
    const sourceParts = currentDir ? currentDir.split('/') : [];

    // Find common prefix length
    let common = 0;
    while (
      common < sourceParts.length &&
      common < targetParts.length - 1 &&
      sourceParts[common] === targetParts[common]
    ) common++;

    const ups   = sourceParts.length - common;
    const downs = targetParts.slice(common);
    const rel   = (ups > 0 ? '../'.repeat(ups) : './') + downs.join('/');

    return `from '${rel.replace(/\.ts$/, '')}'`;
  });
}

// ─── Dependency graph utilities ────────────────────────────────────────────────

export function getConversionOrder(
  fileGraph: { nodes: Array<any>; edges: Array<any> },
  filesByPath: Record<string, any>
): string[] {
  const visited = new Set<string>();
  const order:  string[] = [];

  const visit = (path: string) => {
    if (visited.has(path)) return;
    visited.add(path);
    for (const edge of fileGraph.edges.filter((e: any) => e.from === path)) visit(edge.to);
    order.push(path);
  };

  for (const path of Object.keys(filesByPath)) visit(path);
  return order;
}

export function groupFilesByConversionOrder(
  filesByPath: Record<string, any>,
  fileGraph: { nodes: Array<any>; edges: Array<any> }
): {
  baseTests:   any[];
  testData:    any[];
  utilities:   any[];
  pageObjects: any[];
  sources:     any[];
  tests:       any[];
  configs:     any[];
} {
  const order = getConversionOrder(fileGraph, filesByPath);
  const seen  = new Set<string>();

  const baseTests:   any[] = [];
  const testData:    any[] = [];
  const utilities:   any[] = [];
  const pageObjects: any[] = [];
  const sources:     any[] = [];
  const tests:       any[] = [];
  const configs:     any[] = [];

  const bucket = (file: any) => {
    if (seen.has(file.path)) return;
    seen.add(file.path);
    switch (file.type) {
      case 'baseTest':   baseTests.push(file);   break;
      case 'testData':   testData.push(file);    break;
      case 'utility':    utilities.push(file);   break;
      case 'pageObject': pageObjects.push(file); break;
      case 'source':     sources.push(file);     break;
      case 'test':       tests.push(file);       break;
      case 'config':     configs.push(file);     break;
    }
  };

  for (const path of order) { if (filesByPath[path]) bucket(filesByPath[path]); }
  for (const file of Object.values(filesByPath)) bucket(file);

  return { baseTests, testData, utilities, pageObjects, sources, tests, configs };
}