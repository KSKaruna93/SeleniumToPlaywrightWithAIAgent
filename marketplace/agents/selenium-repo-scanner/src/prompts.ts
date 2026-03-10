/**
 * LLM Prompts for Selenium Test Analysis
 */

export const ANALYZE_SELENIUM_TEST_PROMPT = `Analyze this Selenium test file and extract:
- The number of test cases
- The names of the test cases
- The overall intent of the file
Return a JSON object with keys: testCount, testNames, intent.

File content:
`;

export const getAnalyzeSeleninumTestPrompt = (fileContent: string): string => {
  return ANALYZE_SELENIUM_TEST_PROMPT + fileContent;
};

// ─── Utility File Analysis ──────────────────────────────────────────────────

export const ANALYZE_SELENIUM_UTILITY_PROMPT = `Analyze this Selenium utility/helper file and extract:
- PRIMARY_PURPOSE: What is the main purpose of this utility (e.g., "Page Object for Login page", "WebDriver helper methods", "Custom wait utilities")
- SELENIUM_COMPONENTS: List of Selenium components used (WebDriver, By, WebElement, WebDriverWait, Actions, etc.)
- CONVERSION_REQUIRED: Does this file need conversion to Playwright? (true/false)
- CONVERSION_REASON: Why does it need (or not need) conversion?
- DEPENDENCIES: Any internal dependencies (other files it imports from)
- CUSTOMIZATIONS: Any custom implementations that would need special handling during conversion

Return a JSON object with keys: primaryPurpose, seleniumComponents, conversionRequired, conversionReason, dependencies, customizations.

File path: {filePath}
File content:
`;

export const getAnalyzeSeleniumUtilityPrompt = (fileContent: string, filePath: string): string => {
  return ANALYZE_SELENIUM_UTILITY_PROMPT.replace('{filePath}', filePath) + fileContent;
};

// ─── Source File Analysis ───────────────────────────────────────────────────

export const ANALYZE_SELENIUM_SOURCE_PROMPT = `Analyze this source file for Selenium usage and extract:
- HAS_SELENIUM_USAGE: Does this file directly use Selenium? (true/false)
- SELENIUM_PATTERNS: If yes, what Selenium patterns are used (e.g., "WebDriver instantiation", "Element finding", "Navigation", "Waiting")
- CONVERSION_REQUIRED: Does this file need conversion to Playwright? (true/false)
- CONVERSION_SCOPE: Estimate the scope of changes needed (none, minimal, moderate, significant)
- DEPENDENCIES_ON_UTILITIES: Does this depend on Selenium utilities that would be converted? (list them)
- BUSINESS_LOGIC: Is there business logic independent of Selenium that should be preserved as-is?

Return a JSON object with keys: hasSeleniumUsage, seleniumPatterns, conversionRequired, conversionScope, dependenciesOnUtilities, businessLogic.

File path: {filePath}
File content:
`;

export const getAnalyzeSeleniumSourcePrompt = (fileContent: string, filePath: string): string => {
  return ANALYZE_SELENIUM_SOURCE_PROMPT.replace('{filePath}', filePath) + fileContent;
};

// ─── Configuration Pattern Detection ────────────────────────────────────────

export const ANALYZE_SELENIUM_CONFIG_PROMPT = `Analyze this configuration/properties file for Selenium patterns and extract:
- CONFIG_TYPE: Type of configuration (e.g., "Build config (Maven/Gradle)", "Test properties", "Environment variables", "Selenium configuration", "Browser setup")
- SELENIUM_SETTINGS: List of Selenium-related settings found (browser type, timeouts, wait strategies, driver paths, etc.)
- BROWSER_SETUP_PATTERNS: Any browser setup patterns (headless mode, desired capabilities, window size, etc.)
- WAIT_STRATEGIES: Any wait-related configurations (implicit waits, timeouts, polling intervals)
- DRIVER_CONFIGURATION: Any WebDriver-specific configurations
- MIGRATION_NOTES: Any special notes for migration to Playwright (e.g., "Uses implicit waits which need explicit waits in Playwright", "Custom desired capabilities")

Return a JSON object with keys: configType, seleniumSettings, browserSetupPatterns, waitStrategies, driverConfiguration, migrationNotes.

File path: {filePath}
File content:
`;

export const getAnalyzeSeleniumConfigPrompt = (fileContent: string, filePath: string): string => {
  return ANALYZE_SELENIUM_CONFIG_PROMPT.replace('{filePath}', filePath) + fileContent;
};

// ─── Conversion Feasibility Analysis ────────────────────────────────────────

export const ANALYZE_CONVERSION_FEASIBILITY_PROMPT = `Analyze this Selenium file and assess automatic conversion feasibility:
- COMPLEXITY_LEVEL: Rate the complexity (low, medium, high, very_high)
- COMMAND_USAGE: Are standard Selenium commands used (WebDriver.get, find_element, click, etc.)? (percentage estimate 0-100%)
- CUSTOM_CODE_RATIO: Estimate the ratio of custom code vs. standard Selenium calls (percentage)
- KNOWN_ISSUES: Any patterns that are known to be problematic for auto-conversion (complex waits, custom Page Objects, dynamic locators, etc.)
- CONFIDENCE_SCORE: Confidence level for automatic conversion (0-100%)
- MANUAL_REVIEW_NEEDED: Does this file need manual review before conversion? (true/false)
- BLOCKERS: Any blocking issues that would prevent automatic conversion without manual intervention?

Return a JSON object with keys: complexityLevel, commandUsage, customCodeRatio, knownIssues, confidenceScore, manualReviewNeeded, blockers.

File content (first 3000 chars):
`;

export const getAnalyzeConversionFeasibilityPrompt = (fileContent: string): string => {
  return ANALYZE_CONVERSION_FEASIBILITY_PROMPT + fileContent.substring(0, 3000);
};
