// ─── Test File Analysis ──────────────────────────────────────────────────────

export const ANALYZE_SELENIUM_TEST_PROMPT = `You are a Selenium-to-Playwright migration expert.
Analyze this Selenium test file and extract EVERYTHING needed for a full Playwright rewrite.

Return ONLY a valid JSON object with these exact keys:

{
  "testCount": number,
  "testNames": string[],
  "intent": string,
  "framework": "testng" | "junit4" | "junit5" | "pytest" | "mocha" | "unknown",
  "annotations": {
    "beforeAll": string[],    // e.g. ["@BeforeClass", "@BeforeSuite"]
    "afterAll": string[],
    "beforeEach": string[],   // e.g. ["@BeforeMethod"]
    "afterEach": string[],
    "testAnnotations": string[], // e.g. ["@Test", "@Test(priority=1)", "@Test(dataProvider=...)"]
    "groups": string[],       // TestNG groups/categories
    "dataProviders": string[] // names of @DataProvider methods used
  },
  "locators": [
    {
      "strategy": "id" | "xpath" | "css" | "name" | "className" | "linkText" | "tagName" | "partialLinkText",
      "value": string,
      "context": string  // what element this refers to e.g. "login button"
    }
  ],
  "actions": string[],        // e.g. ["click", "sendKeys", "clear", "submit", "selectByVisibleText"]
  "assertions": [
    {
      "type": string,          // e.g. "assertEquals", "assertTrue", "assertThat"
      "description": string    // what is being asserted
    }
  ],
  "waits": [
    {
      "type": "implicit" | "explicit" | "fluent" | "thread.sleep",
      "condition": string,     // e.g. "visibilityOfElementLocated", "elementToBeClickable"
      "timeoutSeconds": number
    }
  ],
  "browserInteractions": [
    {
      "type": string,          // e.g. "navigate", "switchToFrame", "switchToAlert", "switchToWindow", "executeScript", "uploadFile"
      "detail": string
    }
  ],
  "pageObjectsUsed": string[], // class names of Page Objects instantiated
  "testDataSources": [
    {
      "type": "dataProvider" | "excel" | "csv" | "properties" | "hardcoded" | "database",
      "detail": string
    }
  ],
  "imports": [
    { "module": string, "items": string[] }
  ],
  "baseClass": string | null,  // parent class name if extends something
  "parallelConfig": {
    "enabled": boolean,
    "threadCount": number | null,
    "scope": "method" | "class" | "suite" | null
  }
}`;

export const getAnalyzeSeleninumTestPrompt = (fileContent: string): string =>
  ANALYZE_SELENIUM_TEST_PROMPT + `\n\nFile content:\n${fileContent}`;


// ─── Utility File Analysis ───────────────────────────────────────────────────

export const ANALYZE_SELENIUM_UTILITY_PROMPT = `You are a Selenium-to-Playwright migration expert.
Analyze this Selenium utility/helper file and extract EVERYTHING needed to rewrite it for Playwright.

Return ONLY a valid JSON object with these exact keys:

{
  "primaryPurpose": string,       // e.g. "Page Object for Login page", "WebDriver factory", "Custom wait helper"
  "classType": "page-object" | "base-page" | "driver-manager" | "helper" | "listener" | "util" | "constant" | "data-provider" | "other",
  "seleniumComponents": string[], // exact Selenium classes used: WebDriver, By, WebElement, WebDriverWait, Actions, Select, etc.
  "pageObjectDetails": {
    "url": string | null,           // if navigates to a specific URL
    "locators": [
      {
        "fieldName": string,        // Java field name e.g. "usernameInput"
        "annotation": string,       // e.g. "@FindBy(id=\"username\")"
        "strategy": string,
        "value": string,
        "type": "WebElement" | "List<WebElement>"
      }
    ],
    "methods": [
      {
        "name": string,
        "returnType": string,
        "parameters": string[],
        "actions": string[],        // selenium calls inside this method
        "description": string
      }
    ],
    "usesPageFactory": boolean
  } | null,
  "driverManagerDetails": {
    "browserSupport": string[],     // e.g. ["chrome", "firefox", "edge"]
    "usesWebDriverManager": boolean,
    "usesRemoteWebDriver": boolean,
    "gridUrl": string | null,
    "options": string[],            // ChromeOptions, FirefoxOptions etc.
    "capabilities": string[]        // desired capabilities set
  } | null,
  "conversionRequired": boolean,
  "conversionReason": string,
  "conversionScope": "none" | "minimal" | "moderate" | "significant",
  "playwrightEquivalent": string,   // brief description of what this becomes in Playwright
  "imports": [{ "module": string, "items": string[] }],
  "dependencies": string[],         // other internal files this imports
  "customizations": string[]        // anything needing special handling
}

File path: {filePath}
File content:
`;

export const getAnalyzeSeleniumUtilityPrompt = (fileContent: string, filePath: string): string =>
  ANALYZE_SELENIUM_UTILITY_PROMPT.replace('{filePath}', filePath) + fileContent;


// ─── Source File Analysis ────────────────────────────────────────────────────

export const ANALYZE_SELENIUM_SOURCE_PROMPT = `You are a Selenium-to-Playwright migration expert.
Analyze this source file for any Selenium usage that must be migrated.

Return ONLY a valid JSON object with these exact keys:

{
  "hasSeleniumUsage": boolean,
  "seleniumPatterns": string[],
  "conversionRequired": boolean,
  "conversionReason": string,
  "conversionScope": "none" | "minimal" | "moderate" | "significant",
  "dependenciesOnUtilities": string[],
  "businessLogic": string,
  "imports": [{ "module": string, "items": string[] }]
}

File path: {filePath}
File content:
`;

export const getAnalyzeSeleniumSourcePrompt = (fileContent: string, filePath: string): string =>
  ANALYZE_SELENIUM_SOURCE_PROMPT.replace('{filePath}', filePath) + fileContent;


// ─── Config File Analysis ────────────────────────────────────────────────────

export const ANALYZE_SELENIUM_CONFIG_PROMPT = `You are a Selenium-to-Playwright migration expert.
Analyze this config file and extract everything needed to generate equivalent Playwright config.

Return ONLY a valid JSON object with these exact keys:

{
  "configType": string,
  "buildTool": "maven" | "gradle" | "npm" | "pip" | "unknown" | null,
  "seleniumVersion": string | null,
  "testFramework": "testng" | "junit4" | "junit5" | "pytest" | "mocha" | "jasmine" | "unknown",
  "testFrameworkVersion": string | null,
  "javaVersion": string | null,
  "dependencies": [
    { "groupId": string, "artifactId": string, "version": string }
  ],
  "suiteConfig": {
    "parallel": boolean,
    "threadCount": number | null,
    "suiteFiles": string[],       // testng.xml suite file references
    "listeners": string[],        // registered listeners
    "groups": string[]            // test groups defined
  } | null,
  "browserSetupPatterns": string[],
  "waitStrategies": string[],
  "driverConfiguration": string[],
  "environmentVariables": string[],  // env var names used (not values)
  "baseUrl": string | null,
  "screenshotOnFailure": boolean,
  "reportingConfig": string | null,  // e.g. "ExtentReports", "Allure", "Surefire"
  "migrationNotes": string[]
}

File path: {filePath}
File content:
`;

export const getAnalyzeSeleniumConfigPrompt = (fileContent: string, filePath: string): string =>
  ANALYZE_SELENIUM_CONFIG_PROMPT.replace('{filePath}', filePath) + fileContent;


// ─── Conversion Feasibility ──────────────────────────────────────────────────

export const ANALYZE_CONVERSION_FEASIBILITY_PROMPT = `Analyze this Selenium file for automatic conversion feasibility.

Return ONLY a valid JSON object with these exact keys:

{
  "complexityLevel": "low" | "medium" | "high" | "very_high",
  "commandUsage": number,
  "customCodeRatio": number,
  "knownIssues": string[],
  "confidenceScore": number,
  "manualReviewNeeded": boolean,
  "blockers": string[]
}

File content (first 3000 chars):
`;

export const getAnalyzeConversionFeasibilityPrompt = (fileContent: string): string =>
  ANALYZE_CONVERSION_FEASIBILITY_PROMPT + fileContent.substring(0, 3000);