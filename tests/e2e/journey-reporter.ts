import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { Reporter, TestCase, TestResult, TestStep } from "@playwright/test/reporter";

type Status = "PASSED" | "FAILED" | "SKIPPED";
type Result = [id: string, status: Status];
type VitestReport = {
  testResults: Array<{
    assertionResults: Array<{ ancestorTitles: string[]; title: string; status: string }>;
  }>;
};

function taggedResults(title: string, status: Status): Result[] {
  return [...title.matchAll(/\bUJ-\d{2}-\d{2}(?:-\d{2})?\b/g)].map(([id]) => [id, status]);
}

function stepResults(steps: TestStep[]): Result[] {
  return steps.flatMap(step => [
    ...taggedResults(step.title, step.error ? "FAILED"
      : step.annotations.some(annotation => annotation.type === "skip") ? "SKIPPED" : "PASSED"),
    ...stepResults(step.steps),
  ]);
}

function reportStatus(status: string): Status {
  if (status === "passed") return "PASSED";
  if (["failed", "timedOut", "interrupted"].includes(status)) return "FAILED";
  return "SKIPPED";
}

function combine(statuses: Status[]): Status {
  if (statuses.includes("FAILED")) return "FAILED";
  if (statuses.length && statuses.every(status => status === "PASSED")) return "PASSED";
  return "SKIPPED";
}

function loadVitestResults() {
  const path = process.env.PR_TEST_REPORT;
  if (!path || !existsSync(path)) return [];
  const report = JSON.parse(readFileSync(path, "utf8")) as VitestReport;
  return report.testResults.flatMap(result => result.assertionResults);
}

function scannerFixtures(): Map<string, Status> {
  const root = "tests/fixtures/logbook-scanner";
  const fixtures = new Map<string, Status>();
  for (const folder of readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory())) {
    for (const file of readdirSync(join(root, folder.name))) {
      if (folder.name === "real-world") {
        const base = file.replace(/_log_sheet\.json$/, "");
        if (base !== file) fixtures.set(`real-world/${base}/${base}.jpg`, "SKIPPED");
      } else if (/\.(jpe?g|png|webp)$/i.test(file)) {
        fixtures.set(`${folder.name}/${file}`, "SKIPPED");
      }
    }
  }
  return fixtures;
}

export default class JourneyReporter implements Reporter {
  private readonly playwright = new Map<string, Result[]>();

  onTestEnd(test: TestCase, result: TestResult) {
    const observations = taggedResults(test.title, reportStatus(result.status));
    for (const annotation of result.annotations) {
      if (annotation.type !== "journey-plan-result" || !annotation.description) continue;
      const [status, ...tags] = annotation.description.split(" ");
      if (status === "PASSED" || status === "FAILED" || status === "SKIPPED") {
        observations.push(...taggedResults(tags.join(" "), status));
      }
    }
    observations.push(...stepResults(result.steps));
    this.playwright.set(test.id, observations);
  }

  onEnd() {
    const plan = readFileSync("docs/full-user-journey-test-plan.md", "utf8");
    const cases = new Map<string, string[]>();
    for (const [, anchor] of plan.matchAll(/<a id="(uj-\d{2}-\d{2})"><\/a>/g)) {
      cases.set(anchor.toUpperCase(), []);
    }
    for (const [, anchor] of plan.matchAll(/<a id="(uj-\d{2}-\d{2}-\d{2})"><\/a>/g)) {
      const id = anchor.toUpperCase();
      cases.get(id.slice(0, -3))?.push(id);
    }

    const observed = new Map<string, Status[]>();
    function record(id: string, status: Status) {
      const outcomes = observed.get(id) ?? [];
      outcomes.push(status);
      observed.set(id, outcomes);
    }
    for (const results of this.playwright.values()) {
      for (const [id, status] of results) record(id, status);
    }

    const live = scannerFixtures();
    for (const assertion of loadVitestResults()) {
      const status = reportStatus(assertion.status);
      for (const [id, outcome] of taggedResults(assertion.title, status)) record(id, outcome);
      if (assertion.ancestorTitles.includes("live logbook scanner image fixtures")) {
        const fixture = assertion.title.match(/^extracts expected core values from (.+)$/)?.[1];
        if (fixture) live.set(fixture.replaceAll("'", ""), status);
      }
    }

    const groups = new Map<string, Record<Status, number>>();
    const totals = { PASSED: 0, FAILED: 0, SKIPPED: 0 };
    function count(test: string, status: Status) {
      const counts = groups.get(test) ?? { PASSED: 0, FAILED: 0, SKIPPED: 0 };
      counts[status]++;
      totals[status]++;
      groups.set(test, counts);
    }
    for (const [id, steps] of cases) {
      const caseResults = observed.get(id) ?? [];
      const stepStatuses = steps.map(step => combine(observed.get(step) ?? []));
      const status = caseResults.includes("FAILED") || stepStatuses.includes("FAILED") ? "FAILED"
        : caseResults.includes("PASSED") ? "PASSED" : combine(stepStatuses);
      count(id.slice(0, -3), status);
    }
    for (const [id, status] of live) count(`OPENAI/'${id.split("/")[0]}'/`, status);

    const width = Math.max(4, ...Array.from(groups.keys(), id => id.length));
    const separator = `${"-".repeat(width)} | ----- | ------ | ------ | -------`;
    const rows = ["", `${"Test".padEnd(width)} | Cases | PASSED | FAILED | SKIPPED`,
      separator];
    const sortedGroups = [...groups].sort(([left], [right]) => left.localeCompare(right));
    for (const [id, counts] of [...sortedGroups, ["TOTAL", totals] as const]) {
      if (id === "TOTAL") rows.push(separator);
      const total = counts.PASSED + counts.FAILED + counts.SKIPPED;
      const columns = [
        id.padEnd(width),
        String(total).padStart(5),
        String(counts.PASSED).padStart(6),
        String(counts.FAILED).padStart(6),
        String(counts.SKIPPED).padStart(7),
      ];
      rows.push(columns.join(" | "));
    }
    console.log(rows.join("\n"));
  }
}
