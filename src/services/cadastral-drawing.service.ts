import type { Prisma } from "@prisma/client";
import kinks from "@turf/kinks";
import { polygon } from "@turf/helpers";
import fs from "node:fs/promises";
import { AppError } from "../middlewares/errorHandler";
import { getAnalysis, deleteAnalysis } from "./analysis-store.service";
import { inspectDrawing, storeDrawingAnalysis } from "./cadastral-analysis.service";
import { drawingAttributes, type Attributes } from "./cadastral-attributes";
import { maxBoundaryNotes, parseBoundaryNotes, type BoundaryNote } from "./parcel-boundaries";
import { parseLayerId, parseLayers, readDrawingData } from "./cadastral-layers";
import { lockCompany } from "./company.service";
import { database } from "./database.service";
import { buildPublicHealResult, resolveHealedOutput } from "./heal-result.service";
import {
  materializeStoredFile,
  removeStoredFile,
} from "./object-storage.service";
import { compactReport } from "./public-report.service";
import { activeCompany } from "./spatial-image.service";
import { parseParcelInfo, type ParcelInfo } from "./survey-config";

type Vertex = [number, number];
export type Shape = {
  info?: ParcelInfo;
  attributes?: Attributes;
  boundaryNotes?: BoundaryNote[];
  id: string;
  layerId?: string;
  kind: "point" | "line" | "parcel";
  vertices: Vertex[];
};
type ReviewDecision = "approved" | "rejected";
type DrawingFeatureCollection = {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    id?: string | number;
    properties?: Record<string, unknown> | null;
    geometry?:
      | { type: "Point"; coordinates: unknown }
      | { type: "LineString"; coordinates: unknown[] }
      | { type: "Polygon"; coordinates: unknown[][] }
      | { type: string; coordinates?: unknown };
  }>;
};

const invalid = () => new AppError(400, "هندسهٔ ترسیم معتبر نیست.", "INVALID_DRAWING");
const conflict = () => new AppError(409, "این ترسیم در پنجره‌ای دیگر تغییر کرده است.", "DRAWING_CONFLICT");
const managedNotFound = () =>
  new AppError(404, "ترسیم همکار پیدا نشد.", "MANAGED_DRAWING_NOT_FOUND");

export const parseDrawing = (body: unknown) => {
  const { revision, features, layers, activeLayerId, columns } = (body ?? {}) as Record<string, unknown>;
  const style = parseLayers(layers, activeLayerId);
  const table = drawingAttributes(columns, !!style);
  if (typeof revision !== "number" || !Number.isInteger(revision) ||
      revision < 0 || revision >= 2_147_483_647 || !Array.isArray(features) || features.length > 500)
    throw invalid();
  const ids = new Set<string>();
  let total = 0;
  let remainingNotes = maxBoundaryNotes;
  const shapes: Shape[] = features.map((value: unknown) => {
    const { id, kind, vertices, layerId, info, attributes, boundaryNotes } = (value ?? {}) as Partial<Shape>;
    if (typeof id !== "string" || !/^[a-z\d-]{1,64}$/i.test(id) || ids.has(id) ||
        (kind !== "point" && kind !== "line" && kind !== "parcel") || !Array.isArray(vertices) ||
        vertices.length < (kind === "point" ? 1 : kind === "line" ? 2 : 3) ||
        (kind === "point" && vertices.length !== 1) || vertices.length > 1000)
      throw invalid();
    ids.add(id);
    total += vertices.length;
    if (total > 8000) throw invalid();
    const seen = new Set<string>();
    const points: Vertex[] = vertices.map((point: unknown) => {
      if (!Array.isArray(point) || point.length !== 2 ||
          !point.every((coordinate) => typeof coordinate === "number" && Number.isFinite(coordinate)) ||
          Math.abs(point[0]) > 180 || Math.abs(point[1]) > 85.051129)
        throw invalid();
      const key = point.join(",");
      if (seen.has(key)) throw invalid();
      seen.add(key);
      return [point[0], point[1]];
    });
    if (kind === "parcel") {
      const first = points[0]!;
      const ring = [...points, first];
      const signed = points.reduce((sum, [x, y], index) => {
        const [nextX, nextY] = ring[index + 1]!;
        return sum + (x - first[0]) * (nextY - first[1]) - (y - first[1]) * (nextX - first[0]);
      }, 0);
      if (signed === 0 || kinks(polygon([ring])).features.length) throw invalid();
    }
    if ((info !== undefined || boundaryNotes !== undefined) && kind !== "parcel") throw invalid();
    const notes = boundaryNotes === undefined ? undefined : parseBoundaryNotes(boundaryNotes, remainingNotes);
    remainingNotes -= notes?.length ?? 0;
    return {
      id,
      kind,
      vertices: points,
      ...parseLayerId(layerId, style?.ids),
      ...(notes?.length && { boundaryNotes: notes }),
      ...(attributes !== undefined && { attributes: table.parse(attributes) }),
      ...(info !== undefined && { info: parseParcelInfo(info) }),
    };
  });
  return {
    revision, features: shapes,
    ...(table.columns && { columns: table.columns }),
    ...(style && { layers: style.layers, activeLayerId: style.activeLayerId }),
  };
};

const requireReadyImage = async (tx: Prisma.TransactionClient, imageId: string, companyId: string) => {
  const image = await tx.spatialImage.findFirst({ where: { id: imageId, companyId, status: "ready" }, select: { id: true } });
  if (!image) throw new AppError(404, "تصویر آمادهٔ ترسیم پیدا نشد.", "DRAWING_IMAGE_NOT_FOUND");
};

const requireOwner = async (userId: string) => {
  const company = await activeCompany(database, userId);
  if (company.ownerId !== userId)
    throw new AppError(403, "فقط مدیر شرکت به بررسی ترسیم‌ها دسترسی دارد.", "COMPANY_OWNER_REQUIRED");
  return company;
};

const requireManagedUser = async (
  tx: Prisma.TransactionClient,
  companyId: string,
  userId: string,
) => {
  const member = await tx.companyMember.findFirst({
    where: { companyId, userId },
    select: { user: { select: { id: true, name: true, phone: true } } },
  });
  if (!member) throw managedNotFound();
  return member.user;
};

const drawingFromGeoJson = (
  collection: DrawingFeatureCollection,
  original: ReturnType<typeof parseDrawing>,
) => {
  // Repairs may strip custom GeoJSON properties. Restore membership by stable feature id.
  const membership = new Map(original.features.map((shape) => [shape.id, shape]));
  const features = collection.features.map((feature, index) => {
    const id = feature.properties?.id;
    if (typeof id !== "string")
      throw new AppError(422, `عارضهٔ ${index + 1} شناسهٔ معتبر ندارد.`, "HEALED_DRAWING_INVALID");
    const geometry = feature.geometry;
    if (geometry?.type === "Point" && Array.isArray(geometry.coordinates))
      return { id, kind: "point" as const, vertices: [geometry.coordinates] };
    if (geometry?.type === "LineString" && Array.isArray(geometry.coordinates))
      return { id, kind: "line" as const, vertices: geometry.coordinates };
    if (geometry?.type === "Polygon" && Array.isArray(geometry.coordinates) &&
        geometry.coordinates.length === 1 && Array.isArray(geometry.coordinates[0])) {
      const ring = geometry.coordinates[0] as unknown[];
      const first = ring[0] as unknown[] | undefined;
      const last = ring.at(-1) as unknown[] | undefined;
      const vertices = ring.length > 1 && first?.[0] === last?.[0] && first?.[1] === last?.[1]
        ? ring.slice(0, -1) : ring;
      return { id, kind: "parcel" as const, vertices };
    }
    throw new AppError(
      422,
      "خروجی ترمیم شامل هندسه‌ای است که در ابزار ترسیم قابل نمایش نیست.",
      "HEALED_DRAWING_UNSUPPORTED",
    );
  });
  return parseDrawing({
    ...original,
    features: features.map((feature) => ({
      ...feature,
      layerId: membership.get(feature.id)?.layerId,
      info: membership.get(feature.id)?.info,
      attributes: membership.get(feature.id)?.attributes,
      boundaryNotes: membership.get(feature.id)?.boundaryNotes,
    })),
  });
};

const analysisSummary = async (analysisId: string | null) => {
  if (!analysisId) return null;
  const analysis = await getAnalysis(analysisId);
  if (!analysis) return null;
  return {
    jobId: analysis.id,
    status: analysis.healStatus,
    progress: analysis.healProgress,
    issuesFound: analysis.report.summary.issuesFound,
    issueGroups: analysis.report.summary.issueGroups,
    analyzedAt: analysis.createdAt,
    result: analysis.healStatus === "completed" ? buildPublicHealResult(analysis) : null,
  };
};

export const getCadastralDrawing = async (userId: string, imageId: string) => {
  const { id: companyId } = await activeCompany(database, userId);
  await requireReadyImage(database, imageId, companyId);
  const drawing = await database.cadastralDrawing.findUnique({
    where: { imageId_userId: { imageId, userId } },
    select: {
      revision: true,
      features: true,
      reviewStatus: true,
      reviewedAt: true,
      analysisId: true,
      analysisRevision: true,
      repairAppliedAt: true,
    },
  });
  return drawing
    ? { ...drawing, ...readDrawingData(drawing.features) }
    : { revision: 0, features: [], reviewStatus: "pending" };
};

export const listManagedDrawings = async (ownerId: string, imageId: string) => {
  const company = await requireOwner(ownerId);
  await requireReadyImage(database, imageId, company.id);
  const drawings = await database.cadastralDrawing.findMany({
    where: { imageId, image: { companyId: company.id }, userId: { not: ownerId } },
    orderBy: { updatedAt: "desc" },
    select: {
      userId: true,
      revision: true,
      features: true,
      reviewStatus: true,
      reviewedAt: true,
      analysisId: true,
      analysisRevision: true,
      repairAppliedAt: true,
      updatedAt: true,
      user: { select: { name: true, phone: true } },
    },
  });
  return Promise.all(drawings.map(async ({ features, analysisId, ...drawing }) => ({
    ...drawing,
    featureCount: readDrawingData(features).features.length,
    analysis: await analysisSummary(analysisId),
  })));
};

export const getManagedDrawing = async (ownerId: string, imageId: string, targetUserId: string) => {
  const company = await requireOwner(ownerId);
  await requireReadyImage(database, imageId, company.id);
  const user = await requireManagedUser(database, company.id, targetUserId);
  const drawing = await database.cadastralDrawing.findUnique({
    where: { imageId_userId: { imageId, userId: targetUserId } },
    select: {
      revision: true,
      features: true,
      reviewStatus: true,
      reviewedAt: true,
      analysisId: true,
      analysisRevision: true,
      repairAppliedAt: true,
      updatedAt: true,
    },
  });
  if (!drawing) throw managedNotFound();
  return { ...drawing, ...readDrawingData(drawing.features), user, analysis: await analysisSummary(drawing.analysisId) };
};

// Inspect the editor snapshot without changing the saved revision or a manager's review.
export const analyzeCadastralDraft = async (userId: string, imageId: string, body: unknown) => {
  const company = await activeCompany(database, userId);
  await requireReadyImage(database, imageId, company.id);
  const { features } = parseDrawing(body);
  const { collection, report } = inspectDrawing(features);
  const { summary, issueGroups } = report;
  const job = summary.autoRepairableIssues
    ? await storeDrawingAnalysis(userId, "ترسیم کاداستری.geojson", collection, report)
    : null;
  return { jobId: job?.id ?? null, summary, issueGroups };
};

export const saveCadastralDrawing = async (userId: string, imageId: string, body: unknown, restoredFrom?: number) => {
  const company = await activeCompany(database, userId);
  const { revision, ...document } = parseDrawing(body);
  const features = document.layers ? document : document.features;
  return database.$transaction(async (tx) => {
    await lockCompany(tx, company.id);
    if ((await activeCompany(tx, userId)).id !== company.id)
      throw new AppError(403, "عضویت شرکت تغییر کرده است.", "COMPANY_PLAN_REQUIRED");
    // Keep the ready image available until the drawing has been saved.
    await tx.$queryRaw`SELECT id FROM spatial_images WHERE id = ${imageId}::uuid AND company_id = ${company.id}::uuid FOR SHARE`;
    await requireReadyImage(tx, imageId, company.id);
    if (revision === 0) {
      const created = await tx.cadastralDrawing.createMany({ data: { imageId, userId, features }, skipDuplicates: true });
      if (!created.count) throw conflict();
    } else {
      // Older clients cannot silently erase layer or attribute definitions.
      if ((!document.layers || !document.columns) && restoredFrom === undefined) {
        const current = await tx.cadastralDrawing.findUnique({
          where: { imageId_userId: { imageId, userId } }, select: { features: true },
        });
        if (current && !Array.isArray(current.features)) {
          if (!document.layers) throw conflict();
          const existing = readDrawingData(current.features);
          if ("columns" in existing && existing.columns?.length && !document.columns) throw conflict();
        }
      }
      const updated = await tx.cadastralDrawing.updateMany({
        where: { imageId, userId, revision },
        data: {
          features,
          revision: { increment: 1 },
          reviewStatus: "pending",
          reviewedAt: null,
          reviewedById: null,
          analysisId: null,
          analysisRevision: null,
          analyzedAt: null,
          repairAppliedAt: null,
        },
      });
      if (!updated.count) throw conflict();
    }
    await tx.drawingSnapshot.create({
      data: {
        imageId,
        userId,
        actorId: userId,
        revision: revision + 1,
        document: features,
        action: restoredFrom
          ? "restore:" + restoredFrom
          : (body as { includesRepair?: boolean }).includesRepair === true
            ? "edit-repair"
            : "save",
      },
    });
    return { revision: revision + 1, ...document };
  });
};

export const reviewManagedDrawing = async (
  ownerId: string,
  imageId: string,
  targetUserId: string,
  body: unknown,
) => {
  const { revision, decision } = (body ?? {}) as { revision?: unknown; decision?: unknown };
  if (!Number.isInteger(revision) || (decision !== "approved" && decision !== "rejected"))
    throw new AppError(400, "درخواست بررسی ترسیم معتبر نیست.", "INVALID_DRAWING_REVIEW");
  const company = await requireOwner(ownerId);
  await requireReadyImage(database, imageId, company.id);
  await requireManagedUser(database, company.id, targetUserId);
  const updated = await database.cadastralDrawing.updateMany({
    where: { imageId, userId: targetUserId, revision: revision as number },
    data: {
      reviewStatus: decision as ReviewDecision,
      reviewedAt: new Date(),
      reviewedById: ownerId,
    },
  });
  if (!updated.count) throw conflict();
  return getManagedDrawing(ownerId, imageId, targetUserId);
};

export const analyzeManagedDrawing = async (
  ownerId: string,
  imageId: string,
  targetUserId: string,
  body: unknown,
) => {
  const { revision } = (body ?? {}) as { revision?: unknown };
  if (!Number.isInteger(revision))
    throw new AppError(400, "نسخهٔ ترسیم معتبر نیست.", "INVALID_DRAWING_REVISION");
  const company = await requireOwner(ownerId);
  await requireReadyImage(database, imageId, company.id);
  const user = await requireManagedUser(database, company.id, targetUserId);
  const drawing = await database.cadastralDrawing.findUnique({
    where: { imageId_userId: { imageId, userId: targetUserId } },
    select: { revision: true, features: true, analysisId: true },
  });
  if (!drawing || drawing.revision !== revision) throw conflict();
  if (drawing.analysisId) {
    const currentAnalysis = await getAnalysis(drawing.analysisId);
    if (currentAnalysis && ["queued", "processing"].includes(currentAnalysis.healStatus))
      throw new AppError(
        409,
        "ترمیم این نسخه هنوز در حال پردازش است.",
        "DRAWING_ANALYSIS_ACTIVE",
      );
  }
  const parsed = parseDrawing({ revision, ...readDrawingData(drawing.features) });
  const { collection, report } = inspectDrawing(parsed.features);
  const analysis = await storeDrawingAnalysis(ownerId, `ترسیم ${user.name}.geojson`, collection, report);
  const updated = await database.cadastralDrawing.updateMany({
    where: { imageId, userId: targetUserId, revision: parsed.revision },
    data: {
      analysisId: analysis.id,
      analysisRevision: parsed.revision,
      analyzedAt: new Date(),
      repairAppliedAt: null,
    },
  });
  if (!updated.count) {
    await deleteAnalysis(analysis.id);
    await removeStoredFile(analysis.jobData.filePath);
    throw conflict();
  }
  return {
    jobId: analysis.id,
    status: analysis.healStatus,
    revision,
    report: compactReport(report),
    heal: { method: "POST", path: `/api/heal/${analysis.id}` },
  };
};

export const applyManagedDrawingRepair = async (
  ownerId: string,
  imageId: string,
  targetUserId: string,
  body: unknown,
) => {
  const { revision, jobId } = (body ?? {}) as { revision?: unknown; jobId?: unknown };
  if (!Number.isInteger(revision) || typeof jobId !== "string")
    throw new AppError(400, "درخواست اعمال ترمیم معتبر نیست.", "INVALID_REPAIR_APPLY");
  const company = await requireOwner(ownerId);
  await requireReadyImage(database, imageId, company.id);
  await requireManagedUser(database, company.id, targetUserId);
  const drawing = await database.cadastralDrawing.findUnique({
    where: { imageId_userId: { imageId, userId: targetUserId } },
    select: { revision: true, features: true, analysisId: true, analysisRevision: true },
  });
  if (!drawing || drawing.revision !== revision || drawing.analysisRevision !== revision ||
      drawing.analysisId !== jobId) throw conflict();
  const analysis = await getAnalysis(jobId);
  if (!analysis || analysis.ownerId !== ownerId) throw managedNotFound();
  if (analysis.healStatus !== "completed")
    throw new AppError(409, "ترمیم هنوز کامل نشده است.", "DRAWING_REPAIR_NOT_READY");
  const output = resolveHealedOutput(analysis);
  if (!output)
    throw new AppError(410, "خروجی ترمیم در دسترس نیست.", "DRAWING_REPAIR_EXPIRED");
  const materialized = await materializeStoredFile(output.filePath, output.fileName);
  try {
    const collection = JSON.parse(
      await fs.readFile(materialized.filePath, "utf8"),
    ) as DrawingFeatureCollection;
    if (collection.type !== "FeatureCollection" || !Array.isArray(collection.features))
      throw new AppError(422, "خروجی ترمیم معتبر نیست.", "HEALED_DRAWING_INVALID");
    const original = parseDrawing({ revision, ...readDrawingData(drawing.features) });
    const { revision: previousRevision, ...healed } = drawingFromGeoJson(collection, original);
    await database.$transaction(async (tx) => {
      await lockCompany(tx, company.id);
      const currentCompany = await activeCompany(tx, ownerId);
      if (currentCompany.ownerId !== ownerId || currentCompany.id !== company.id) throw managedNotFound();
      await requireReadyImage(tx, imageId, company.id);
      await requireManagedUser(tx, company.id, targetUserId);
      const updated = await tx.cadastralDrawing.updateMany({
        where: { imageId, userId: targetUserId, revision: previousRevision, analysisId: jobId },
        data: {
          features: healed.layers ? healed : healed.features,
          revision: { increment: 1 },
          reviewStatus: "pending",
          reviewedAt: null,
          reviewedById: null,
          repairAppliedAt: new Date(),
        },
      });
      if (!updated.count) throw conflict();
      await tx.drawingSnapshot.create({
        data: {
          imageId,
          userId: targetUserId,
          actorId: ownerId,
          revision: previousRevision + 1,
          document: healed.layers ? healed : healed.features,
          action: "repair",
        },
      });
    });
    return getManagedDrawing(ownerId, imageId, targetUserId);
  } finally {
    await materialized.cleanup();
  }
};
