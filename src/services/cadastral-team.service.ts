import type { Prisma } from "@prisma/client";

import { AppError } from "../middlewares/errorHandler";
import { readDrawingData } from "./cadastral-layers";
import { database } from "./database.service";
import { activeCompany } from "./spatial-image.service";

const readyCompany = async (userId: string, imageId: string) => {
  const company = await activeCompany(database, userId);
  const image = await database.spatialImage.findFirst({
    where: { id: imageId, companyId: company.id, status: "ready" },
    select: { id: true },
  });
  if (!image) throw new AppError(404, "تصویر آمادهٔ ترسیم پیدا نشد.", "DRAWING_IMAGE_NOT_FOUND");
  return company;
};

// Only read layer metadata. The caller already has their own editable document.
// A link is a fallback style snapshot, never another definition of the source layer.
export const companyLayers = async (userId: string, imageId: string) => {
  const company = await readyCompany(userId, imageId);
  const rows = await database.$queryRaw<Array<{ layers: Prisma.JsonArray }>>`
    SELECT d.features -> 'layers' AS layers
    FROM cadastral_drawings d
    JOIN spatial_images i ON i.id = d.image_id
    JOIN companies c ON c.id = i.company_id
    WHERE c.id = ${company.id}::uuid AND i.status = 'ready'
      AND (d.user_id = c.owner_id OR EXISTS (
        SELECT 1 FROM company_members m WHERE m.company_id = c.id AND m.user_id = d.user_id
      ))
      AND NOT (d.image_id = ${imageId}::uuid AND d.user_id = ${userId}::uuid)
      AND jsonb_typeof(d.features -> 'layers') = 'array'
    ORDER BY d.image_id, d.user_id
  `;
  return rows.flatMap(({ layers }) =>
    layers.filter(
      (layer) =>
        layer &&
        typeof layer === "object" &&
        !Array.isArray(layer) &&
        layer.id !== "0" &&
        layer.shared !== true,
    ),
  );
};

export const teamPreview = async (userId: string, imageId: string) => {
  const company = await readyCompany(userId, imageId);
  if (company.ownerId !== userId)
    throw new AppError(
      403,
      "پیش‌نمایش تیمی فقط برای مدیر شرکت فعال است.",
      "COMPANY_OWNER_REQUIRED",
    );

  const records = await database.cadastralDrawing.findMany({
    where: {
      imageId,
      image: { companyId: company.id, status: "ready" },
      OR: [{ userId: company.ownerId }, { user: { companyMembership: { companyId: company.id } } }],
    },
    select: { userId: true, user: { select: { name: true } }, revision: true, features: true, reviewStatus: true },
    orderBy: { userId: "asc" },
  });
  return records.map(({ userId: authorId, user, revision, features, reviewStatus }) => ({
    authorId,
    authorName: user.name,
    mine: authorId === userId,
    reviewStatus,
    revision,
    ...readDrawingData(features),
  }));
};
