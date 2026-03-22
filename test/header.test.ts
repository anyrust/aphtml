/**
 * Tests – Header parsing and generation
 */

import {
  parsePageHeader,
  parseModuleHeader,
  generatePageHeader,
  generateModuleHeader,
  hasPageHeader,
  hasModuleHeader,
  stripPageHeader,
} from "../src/header";

// ---------------------------------------------------------------------------
// Page header
// ---------------------------------------------------------------------------

const SAMPLE_PAGE_HTML = `<!-- AP-PAGE-HEADER START
# Page: dashboard
## App: MyApp
## Title: Main Dashboard
## Purpose
User dashboard showing metrics and quick actions
## Modules
- theme.css
- chart-utils.js
## Changelog
- 2026-03-22: initial
AP-PAGE-HEADER END -->
<!DOCTYPE html>
<html><body><h1>Dashboard</h1></body></html>`;

describe("parsePageHeader", () => {
  it("parses a valid page header", () => {
    const result = parsePageHeader(SAMPLE_PAGE_HTML);
    expect(result).not.toBeNull();
    expect(result!.name).toBe("dashboard");
    expect(result!.appName).toBe("MyApp");
    expect(result!.title).toBe("Main Dashboard");
    expect(result!.summary).toContain("metrics");
    expect(result!.modules).toEqual(["theme.css", "chart-utils.js"]);
  });

  it("returns null when no header present", () => {
    expect(parsePageHeader("<html></html>")).toBeNull();
  });
});

describe("generatePageHeader", () => {
  it("generates a roundtrippable header", () => {
    const meta = {
      name: "login",
      appName: "TestApp",
      title: "Login Page",
      summary: "User login form",
      modules: ["theme.css"],
    };
    const header = generatePageHeader(meta);
    expect(header).toContain("AP-PAGE-HEADER START");
    expect(header).toContain("# Page: login");
    expect(header).toContain("## App: TestApp");
    expect(header).toContain("- theme.css");

    const parsed = parsePageHeader(header);
    expect(parsed).not.toBeNull();
    expect(parsed!.name).toBe("login");
    expect(parsed!.modules).toContain("theme.css");
  });
});

describe("hasPageHeader / stripPageHeader", () => {
  it("detects presence", () => {
    expect(hasPageHeader(SAMPLE_PAGE_HTML)).toBe(true);
    expect(hasPageHeader("<html></html>")).toBe(false);
  });

  it("removes header", () => {
    const stripped = stripPageHeader(SAMPLE_PAGE_HTML);
    expect(stripped).not.toContain("AP-PAGE-HEADER");
    expect(stripped).toContain("<html>");
  });
});

// ---------------------------------------------------------------------------
// Module header
// ---------------------------------------------------------------------------

const SAMPLE_CSS_MODULE = `/* AP-MODULE-HEADER START
# Module: theme
## Type: css
## Purpose
Global color tokens and typography
## Exports
- --color-primary
- --color-surface
## Tags
theme, colors, typography
AP-MODULE-HEADER END */

:root {
  --color-primary: #6200ee;
  --color-surface: #ffffff;
}`;

describe("parseModuleHeader (CSS)", () => {
  it("parses a valid module header", () => {
    const result = parseModuleHeader(SAMPLE_CSS_MODULE);
    expect(result).not.toBeNull();
    expect(result!.name).toBe("theme");
    expect(result!.type).toBe("css");
    expect(result!.purpose).toContain("Global color");
    expect(result!.exports).toContain("--color-primary");
    expect(result!.tags).toContain("theme");
    expect(result!.tags).toContain("colors");
  });
});

describe("generateModuleHeader", () => {
  it("generates a valid module header", () => {
    const meta = {
      name: "chart-utils",
      type: "js" as const,
      purpose: "Chart rendering helpers",
      exports: ["renderBarChart", "renderLineChart"],
      tags: ["chart", "canvas"],
    };
    const header = generateModuleHeader(meta);
    expect(header).toContain("AP-MODULE-HEADER START");
    expect(header).toContain("# Module: chart-utils");
    expect(header).toContain("## Type: js");
    expect(header).toContain("- renderBarChart");

    const parsed = parseModuleHeader(header + "\n\nfunction renderBarChart() {}");
    expect(parsed).not.toBeNull();
    expect(parsed!.name).toBe("chart-utils");
    expect(parsed!.type).toBe("js");
  });
});

describe("hasModuleHeader", () => {
  it("detects module headers", () => {
    expect(hasModuleHeader(SAMPLE_CSS_MODULE)).toBe(true);
    expect(hasModuleHeader(":root { --x: 1 }")).toBe(false);
  });
});
