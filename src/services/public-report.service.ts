import type { DryRunIssue, DryRunReport } from "./dry-run.service";
import { AppError } from "../middlewares/errorHandler";

/** Keep analytical data intact; only change the representation sent to map clients. */
export function compactReport(report: DryRunReport) {
  return {
    ...report,
    checks: {},
    issues: report.issues.flatMap((issue, issueIndex) =>
      issue.disposition === "ManualReview" ? [{ ...issue, issueIndex, details: {} }] : [],
    ),
    issueDetails: { paginated: true, total: report.issues.length },
  };
}

export function issuePage(report: Pick<DryRunReport, "issues">, query: Record<string, unknown>) {
  const integer = (key: string, fallback: number, max: number) => {
    const value = query[key];
    if (value === undefined) return fallback;
    if (typeof value !== "string" || !/^\d+$/.test(value) ||
        !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > max)
      throw new AppError(400, `Invalid ${key}`, "INVALID_PAGINATION");
    return Number(value);
  };
  const page = integer("page", 1, Number.MAX_SAFE_INTEGER);
  const limit = integer("limit", 25, 100);
  if (query.code !== undefined && (typeof query.code !== "string" || query.code.length > 128))
    throw new AppError(400, "Invalid issue code", "INVALID_ISSUE_CODE");
  const { feature, disposition } = query;
  if (disposition !== undefined && disposition !== "ManualReview" && disposition !== "AutoRepairAvailable")
    throw new AppError(400, "Invalid disposition", "INVALID_DISPOSITION");
  if (feature !== undefined && (typeof feature !== "string" || feature.length > 128))
    throw new AppError(400, "Invalid feature filter", "INVALID_FEATURE_FILTER");
  const search = feature?.trim().toLowerCase();
  const matches = (index: number | null, id: number | string | null) =>
    !search || (index !== null && index >= 0 && String(index + 1) === search) ||
    (id !== null && String(id).toLowerCase().includes(search));
  const items: Array<DryRunReport["issues"][number] & { issueIndex: number }> = [];
  const start = (page - 1) * limit;
  if (!Number.isSafeInteger(start)) throw new AppError(400, "Invalid page", "INVALID_PAGINATION");
  let total = 0;
  report.issues.forEach((issue, issueIndex) => {
    if (query.code !== undefined && issue.code !== query.code) return;
    if (disposition && issue.disposition !== disposition) return;
    if (!matches(issue.featureIndex, issue.featureId) && !matches(issue.relatedFeatureIndex, issue.relatedFeatureId)) return;
    if (total >= start && items.length < limit) items.push({ ...issue, issueIndex });
    total++;
  });
  return { items, page, limit, total };
}

// Output order changes during healing. Expose a review link only for the same
// rule and same original parcel(s). Never match by a possibly duplicated ID.
export function linkOutputReviews(
  input: DryRunIssue[],
  output: DryRunIssue[],
  sourceToOutput: Record<number, number>,
) {
  const key = (issue: DryRunIssue, indexes: number[]) =>
    JSON.stringify([issue.check, issue.code, indexes.sort((a, b) => a - b)]);
  const indexes = (issue: DryRunIssue) =>
    [issue.featureIndex, issue.relatedFeatureIndex].filter((i): i is number => i !== null && i >= 0);
  const links = new Map<string, number | null>();
  input.forEach((issue, index) => {
    if (issue.disposition !== "ManualReview") return;
    const mapped = indexes(issue).map(i => sourceToOutput[i]);
    if (mapped.length && mapped.every((i): i is number => i !== undefined)) {
      const id = key(issue, mapped);
      links.set(id, links.has(id) ? null : index);
    }
  });
  return output.map(issue => {
    if (issue.disposition !== "ManualReview") return issue;
    const reviewIssueIndex = links.get(key(issue, indexes(issue)));
    return reviewIssueIndex == null ? issue : { ...issue, reviewIssueIndex };
  });
}
