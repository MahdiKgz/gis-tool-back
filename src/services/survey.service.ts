import type { Prisma } from "@prisma/client";
import { z } from "zod";

import { AppError } from "../middlewares/errorHandler";
import { parseDrawing, saveCadastralDrawing } from "./cadastral-drawing.service";
import { readDrawingData } from "./cadastral-layers";
import { teamPreview } from "./cadastral-team.service";
import { lockCompany } from "./company.service";
import { database } from "./database.service";
import { activeCompany } from "./spatial-image.service";
import { type Config, invalidProject, parseConfig, validated } from "./survey-config";
import { inspectProject } from "./survey-quality";

const denied = () => new AppError(403, "دسترسی به این بخش مجاز نیست.", "SURVEY_DENIED");
const stale = () =>
  new AppError(409, "نسخه تغییر کرده است. اطلاعات را به‌روز کنید.", "SURVEY_CONFLICT");
const missing = () => new AppError(404, "رکورد پروژه پیدا نشد.", "SURVEY_MISSING");
const revision = z.number().int().min(0).max(2147483646);
const uid = z.uuid();
async function context(tx: Prisma.TransactionClient, user: string, imageId: string, write = false) {
  const initial = await activeCompany(tx, user);
  if (write) await lockCompany(tx, initial.id);
  const company = write ? await activeCompany(tx, user) : initial;
  if (initial.id !== company.id) throw denied();
  const image = await tx.spatialImage.findFirst({
    where: { id: imageId, companyId: company.id, status: "ready" },
    select: {
      project: true,
      company: {
        select: {
          name: true,
          owner: { select: { name: true, id: true } },
          members: { select: { user: { select: { id: true, name: true } } } },
        },
      },
    },
  });
  if (!image) throw missing();
  const owner = user === company.ownerId;
  const people = [image.company.owner, ...image.company.members.map((m) => m.user)];
  return {
    owner,
    people,
    company: image.company.name,
    config: (image.project?.config ?? null) as Config | null,
    revision: image.project?.revision ?? 0,
  };
}
const openStates = ["open", "submitted"];
export async function getProject(user: string, imageId: string) {
  const c = await context(database, user, imageId);
  const notes = await database.drawingNote.findMany({
    where: { imageId, ...(!c.owner && { userId: user }), state: { in: openStates } },
    orderBy: { updatedAt: "desc" },
  });
  return { ...c, me: user, notes };
}
export async function inbox(user: string) {
  const c = await activeCompany(database, user);
  const rows = await database.drawingNote.findMany({
    where: {
      state: { in: openStates },
      ...(user !== c.ownerId && { userId: user }),
      drawing: { image: { companyId: c.id, status: "ready" } },
    },
    select: {
      id: true,
      imageId: true,
      userId: true,
      state: true,
      message: true,
      shapeId: true,
      position: true,
      edge: true,
      revision: true,
    },
    orderBy: { updatedAt: "desc" },
  });
  return rows.map((row) => ({ ...row, mine: row.userId === user }));
}
export async function updateProject(user: string, imageId: string, input: unknown) {
  const data = validated(z.object({ revision, config: z.unknown() }), input);
  return database.$transaction(async (tx) => {
    const c = await context(tx, user, imageId, true);
    if (!c.owner) throw denied();
    if (c.revision !== data.revision) throw stale();
    const config = parseConfig(data.config, new Set(c.people.map((p) => p.id)));
    await tx.surveyProject.upsert({
      where: { imageId },
      create: { imageId, config },
      update: { config, revision: { increment: 1 } },
    });
    return { revision: data.revision + 1 };
  });
}
export async function createNote(user: string, imageId: string, input: unknown) {
  const data = validated(
    z.object({
      userId: uid,
      revision,
      shapeId: z.string().min(1).max(64),
      edge: z.number().int().nonnegative().nullable(),
      message: z.string().trim().min(1).max(500),
    }),
    input,
  );
  return database.$transaction(async (tx) => {
    const c = await context(tx, user, imageId, true);
    if (!c.owner || !c.people.some((p) => p.id === data.userId)) throw denied();
    const doc = await tx.cadastralDrawing.findUnique({
      where: { imageId_userId: { imageId, userId: data.userId } },
    });
    if (!doc || doc.revision !== data.revision) throw stale();
    const shape = parseDrawing({
      revision: doc.revision,
      ...readDrawingData(doc.features),
    }).features.find((f) => f.id === data.shapeId);
    if (!shape) throw missing();
    const index = data.edge;
    const vertices = shape.vertices;
    let position = vertices[0]!;
    if (index !== null) {
      if (shape.kind === "point" || index >= vertices.length - (shape.kind === "line" ? 1 : 0))
        throw invalidProject();
      const a = vertices[index]!,
        b = vertices[(index + 1) % vertices.length]!;
      position = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    }
    return tx.drawingNote.create({ data: { ...data, imageId, authorId: user, position } });
  });
}
export async function changeNote(user: string, imageId: string, input: unknown) {
  const data = validated(
    z.object({ id: uid, state: z.enum(["open", "submitted", "closed"]) }),
    input,
  );
  return database.$transaction(async (tx) => {
    const c = await context(tx, user, imageId, true);
    const old = await tx.drawingNote.findFirst({
      where: { imageId, id: data.id },
      include: { drawing: { select: { revision: true } } },
    });
    if (!old) throw missing();
    if (data.state === "submitted") {
      if (old.userId !== user || old.state !== "open") throw denied();
      if (old.drawing.revision <= old.revision)
        throw new AppError(409, "ابتدا نسخهٔ اصلاح‌شده را ذخیره کنید.", "EDIT_REQUIRED");
    } else if (
      !c.owner ||
      old.state === "closed" ||
      (data.state === "open" && old.state !== "submitted")
    )
      throw denied();
    if (
      data.state === "closed" &&
      old.state === "submitted" &&
      old.drawing.revision !== old.revision
    )
      throw stale();
    return tx.drawingNote.update({
      where: { id: old.id },
      data: { state: data.state, revision: old.drawing.revision },
    });
  });
}
async function authorizeHistory(user: string, imageId: string, target: string) {
  const c = await context(database, user, imageId);
  if ((target !== user && !c.owner) || !c.people.some((p) => p.id === target)) throw denied();
  return c;
}
export async function history(user: string, imageId: string, target: string, rawRevision?: string) {
  const c = await authorizeHistory(user, imageId, target);
  const where = { imageId, userId: target };
  if (rawRevision !== undefined) {
    const n = validated(revision, Number(rawRevision));
    const snapshot = await database.drawingSnapshot.findFirst({ where: { ...where, revision: n } });
    if (!snapshot) throw missing();
    return { revision: n, ...readDrawingData(snapshot.document) };
  }
  const snapshots = await database.drawingSnapshot.findMany({
    where,
    select: { revision: true, savedAt: true, action: true, actorId: true },
    orderBy: { revision: "desc" },
  });
  return snapshots.map((s) => ({
    ...s,
    actor:
      s.action === "baseline"
        ? "نسخهٔ اولیه"
        : (c.people.find((p) => p.id === s.actorId)?.name ?? "عضو پیشین"),
  }));
}
export async function restore(user: string, imageId: string, input: unknown) {
  const data = validated(z.object({ revision, from: revision }), input);
  if (!data.from || data.from >= data.revision) throw invalidProject();
  const previous = await history(user, imageId, user, String(data.from));
  if (Array.isArray(previous)) throw missing();
  const drawing = parseDrawing(previous);
  return saveCadastralDrawing(user, imageId, { ...drawing, revision: data.revision }, data.from);
}
export async function quality(user: string, imageId: string) {
  const c = await getProject(user, imageId);
  if (!c.owner) throw denied();
  if (!c.config)
    throw new AppError(409, "ابتدا پروژه و استانداردهای آن را ذخیره کنید.", "PROJECT_REQUIRED");
  const rows = await teamPreview(user, imageId);
  const result = inspectProject(rows, c.config, c.notes.length);
  return { ...result, projectRevision: c.revision };
}
