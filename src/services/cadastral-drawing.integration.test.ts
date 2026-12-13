import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import test from "node:test";

const integration = process.env.CADASTRAL_INTEGRATION === "1" ? test : test.skip;
integration("cadastral drawings are personal, image-scoped, company-gated and revision-checked", async (t) => {
  const { default: express } = await import("express");
  const { router } = await import("../routes/business.route");
  const { globalErrorHandler } = await import("../middlewares/errorHandler");
  const { database } = await import("./database.service");
  const { createAccessToken } = await import("./token.service");
  const app = express();
  app.use(express.json(), router, globalErrorHandler);
  const server = app.listen(0, "127.0.0.1");
  const userIds: string[] = [];
  const companyIds: string[] = [];
  t.after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await database.spatialImage.deleteMany({ where: { companyId: { in: companyIds } } });
    await database.company.deleteMany({ where: { id: { in: companyIds } } });
    await database.user.deleteMany({ where: { id: { in: userIds } } });
    await database.$disconnect();
  });
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/company/spatial-images`;
  const newUser = async (planCode: "starter" | "advanced") => {
    const user = await database.user.create({ data: {
      name: "Cadastral test", phone: `t${randomUUID().slice(0, 15)}`, passwordHash: "unused", planCode,
    } });
    userIds.push(user.id);
    return user.id;
  };
  const ownerId = await newUser("advanced");
  const memberId = await newUser("starter");
  const outsider = await newUser("advanced");
  for (const userId of [ownerId, outsider]) {
    const company = await database.company.create({ data: { ownerId: userId, name: "Cadastral test" } });
    companyIds.push(company.id);
  }
  const companyId = companyIds[0]!;
  await database.companyMember.create({ data: { companyId, userId: memberId } });
  const createImage = (status: "ready" | "processing") => database.spatialImage.create({ data: {
    companyId, uploaderId: ownerId, name: "test.tif", size: 1n, expiresAt: new Date(), status,
  } });
  const image = await createImage("ready");
  const processing = await createImage("processing");

  const request = (userId: string, drawing?: object, imageId = image.id) => fetch(`${base}/${imageId}/drawing`, {
    method: drawing ? "PUT" : "GET",
    headers: {
      Authorization: `Bearer ${createAccessToken({ id: userId, roles: ["user"] })}`,
      ...(drawing ? { "Content-Type": "application/json" } : {}),
    },
    ...(drawing ? { body: JSON.stringify(drawing) } : {}),
  });
  const layers = [
    { id: "0", name: "0", color: "#0ea5e9", width: 3, lineType: "solid" },
    { id: "survey", name: "نقشه‌برداری", color: "#16a34a", width: 2, lineType: "dotted" },
  ];
  const layerSettings = { layers, activeLayerId: "survey" };
  const features = [
    { id: "parcel", layerId: "survey", kind: "parcel", vertices: [[51, 35], [52, 35], [52, 36], [51, 36]] },
  ];
  assert.equal((await request(outsider)).status, 404);
  assert.equal((await request(memberId, undefined, processing.id)).status, 404);
  assert.deepEqual((await (await request(memberId)).json()).data, { revision: 0, features: [] });

  const checkDraft = (userId: string, draft: object[]) => fetch(`${base}/${image.id}/drawing/analyze`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${createAccessToken({ id: userId, roles: ["user"] })}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ revision: 0, ...layerSettings, features: draft }),
  });
  const lot = { id: "draft", kind: "parcel", layerId: "survey",
    vertices: [[51,35],[51.001,35],[51.001,35.001],[51,35.001]] };
  assert.equal((await checkDraft(outsider, [lot])).status, 404);
  assert.equal((await checkDraft(memberId, [])).status, 409);
  const clean = (await (await checkDraft(ownerId, [lot])).json()).data;
  assert.equal(clean.summary.issuesFound, 0);
  assert.equal(clean.jobId, null);
  const draftResult = (await (await checkDraft(memberId, [{ ...lot, vertices: [...lot.vertices].reverse() }])).json()).data;
  assert.equal(draftResult.summary.autoRepairableIssues, 1);
  const store = await import("./analysis-store.service");
  const draftJob = await store.getAnalysis(draftResult.jobId);
  assert.ok(draftJob);
  t.after(async () => {
    await fs.rm(draftJob.jobData.filePath, { force: true });
    await store.deleteAnalysis(draftJob.id);
  });
  assert.equal(draftJob.ownerId, memberId);
  assert.equal((await (await request(memberId)).json()).data.revision, 0);

  const requests = await Promise.all([
    request(memberId, { revision: 0, features, ...layerSettings }),
    request(memberId, { revision: 0, features, ...layerSettings }),
  ]);
  assert.deepEqual(requests.map(({ status }) => status).sort(), [200, 409]);
  assert.deepEqual((await (await request(memberId)).json()).data, { revision: 1, features, ...layerSettings });
  assert.deepEqual((await (await request(ownerId)).json()).data, { revision: 0, features: [] });
  assert.equal((await request(memberId, { revision: 1, features: [] })).status, 409);

  // A legacy drawing can acquire a layer catalog without rewriting its geometry.
  const legacy = [{ id: "legacy", kind: "line", vertices: [[51, 35], [52, 36]] }];
  assert.equal((await request(ownerId, { revision: 0, features: legacy })).status, 200);
  assert.deepEqual((await (await request(ownerId)).json()).data.features, legacy);
  assert.equal((await request(ownerId, { revision: 1, features: legacy, ...layerSettings })).status, 200);
  const upgraded = (await (await request(ownerId)).json()).data;
  assert.deepEqual(upgraded.layers, layers);
  assert.deepEqual(upgraded.features, legacy);

  assert.equal((await request(memberId, { revision: 1, features: [], ...layerSettings })).status, 200);
  assert.deepEqual((await (await request(memberId)).json()).data, { revision: 2, features: [], ...layerSettings });

  await database.companyMember.delete({ where: { userId: memberId } });
  assert.equal((await request(memberId)).status, 403);
  assert.equal((await request(memberId, { revision: 2, features })).status, 403);
  await database.spatialImage.delete({ where: { id: image.id } });
  assert.equal(await database.cadastralDrawing.count({ where: { imageId: image.id } }), 0);
});
