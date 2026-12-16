import assert from "node:assert/strict";
import test from "node:test";
import { compactReport, issuePage, linkOutputReviews } from "./public-report.service";
import type { DryRunReport, DryRunIssue } from "./dry-run.service";

const issue = (index: number): DryRunIssue => ({
  check: "precision", code: index % 2 ? "PRECISION" : "GAP", featureIndex: index,
  featureId: null, relatedFeatureIndex: null, relatedFeatureId: null, geometryType: "Polygon",
  location: { geometryCollectionPath: [], relatedGeometryCollectionPath: [], coordinatePath: [0, 1], relatedCoordinatePath: null, polygonPath: null, relatedPolygonPath: null },
  disposition: index === 51 ? "ManualReview" : "AutoRepairAvailable", details: { diagnostic: "x".repeat(1000) },
});
const report = {
  mode: "dry-run", valid: false, summary: { issuesFound: 100 }, issueGroups: [],
  affectedFeatureCollection: { type: "FeatureCollection", features: [] }, appliedOptions: {},
  issues: Array.from({ length: 100 }, (_, i) => issue(i)), checks: { verbose: "x".repeat(10000) },
} as unknown as DryRunReport;

test("compact reports preserve geometry and counts, retain stable manual issue indices and never mutate diagnostics", () => {
  const before = JSON.stringify(report);
  const compact = compactReport(report);
  assert.equal(compact.summary, report.summary);
  assert.equal(compact.affectedFeatureCollection, report.affectedFeatureCollection);
  assert.equal(compact.issues.length, 1);
  assert.equal(compact.issues[0]!.issueIndex, 51);
  assert.deepEqual(compact.issues[0]!.details, {});
  assert.deepEqual(compact.checks, {});
  assert.equal(compact.issueDetails.total, 100);
  assert.equal(JSON.stringify(report), before);
  assert.ok(JSON.stringify(compact).length < before.length / 20);
});
test("issue pages filter before pagination and retain original indices and complete details", () => {
  const page = issuePage(report, { page: "2", limit: "10", code: "PRECISION" });
  assert.equal(page.total, 50);
  assert.equal(page.items[0]!.issueIndex, 21);
  assert.equal(page.items.length, 10);
  assert.deepEqual(page.items[0]!.details, report.issues[21]!.details);
  assert.equal(issuePage(report, { page: "999" }).items.length, 0);
  for (const query of [{ limit: "101" }, { limit: "0" }, { page: "-1" }, { page: ["1"] }, { page: "9007199254740991", limit: "100" }, { code: ["GAP"] }])
    assert.throws(() => issuePage(report, query));
});

test("inspector filters both sides before paging without reassigning issue indices", () => {
  const issues = [...report.issues];
  issues[51] = { ...issue(51), relatedFeatureIndex: 113, relatedFeatureId: "PARCEL-East" };
  for (const feature of ["east", "114", "52"]) {
    const page = issuePage({ issues }, { disposition: "ManualReview", feature, limit: "1" });
    assert.equal(page.total, 1);
    assert.equal(page.items[0]?.issueIndex, 51);
  }
  assert.equal(issuePage({ issues }, { disposition: "AutoRepairAvailable", feature: "east" }).total, 0);
  for (const query of [{ disposition: "invalid" }, { feature: ["east"] }, { feature: "x".repeat(129) }])
    assert.throws(() => issuePage({ issues }, query));
});

test("output review uses mapped parcel indexes even after reordering, never shared feature IDs", () => {
  const original = { ...issue(51), relatedFeatureIndex: 1, featureId: "duplicate" };
  const output = { ...original, featureIndex: 2, relatedFeatureIndex: 5 };
  const linked = linkOutputReviews([issue(0), original], [output, { ...output, featureIndex: 3 }], { 51: 5, 1: 2 });
  assert.equal(linked[0]?.reviewIssueIndex, 1);
  assert.equal(linked[1]?.reviewIssueIndex, undefined);
  assert.equal(linkOutputReviews([original, original], [output], { 51: 5, 1: 2 })[0]?.reviewIssueIndex, undefined);
  assert.equal(linkOutputReviews([original], [output], { 51: 5 })[0]?.reviewIssueIndex, undefined);
});
