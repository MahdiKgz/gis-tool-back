import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import test from "node:test";

const integration = process.env.CADASTRAL_INTEGRATION === "1" ? test : test.skip;
integration(
  "company layer sharing and team preview isolate companies, images and former members",
  async (t) => {
    const { default: express } = await import("express");
    const { router } = await import("../routes/business.route");
    const { globalErrorHandler } = await import("../middlewares/errorHandler");
    const { database } = await import("./database.service");
    const { createAccessToken } = await import("./token.service");
    const app = express();
    app.use(express.json(), router, globalErrorHandler);
    const server = app.listen(0, "127.0.0.1");
    const users: string[] = [];
    const companies: string[] = [];
    t.after(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await database.spatialImage.deleteMany({ where: { companyId: { in: companies } } });
      await database.companyMember.deleteMany({ where: { companyId: { in: companies } } });
      await database.company.deleteMany({ where: { id: { in: companies } } });
      await database.user.deleteMany({ where: { id: { in: users } } });
      await database.$disconnect();
    });
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/company/spatial-images`;
    const createUser = async (name: string, owner = false) => {
      const { id } = await database.user.create({
        data: {
          name,
          phone: `t${randomUUID().slice(0, 15)}`,
          passwordHash: "unused",
          planCode: owner ? "advanced" : "starter",
        },
      });
      users.push(id);
      if (owner) {
        const company = await database.company.create({ data: { name, ownerId: id } });
        companies.push(company.id);
      } else
        await database.companyMember.create({ data: { companyId: companies[0]!, userId: id } });
      return id;
    };
    const owner = await createUser("owner", true);
    const a = await createUser("one");
    const b = await createUser("two");
    const outside = await createUser("outsider", true);
    const createImage = async (companyId: string, uploaderId: string) =>
      (
        await database.spatialImage.create({
          data: {
            name: "sample.tif",
            companyId,
            uploaderId,
            size: 1n,
            status: "ready",
            expiresAt: new Date(),
          },
        })
      ).id;
    const image = await createImage(companies[0]!, owner);
    const second = await createImage(companies[0]!, owner);
    const external = await createImage(companies[1]!, outside);
    const request = (id: string, path: string, img = image, body?: object) =>
      fetch(`${base}/${img}/${path}`, {
        method: body ? "PUT" : "GET",
        headers: {
          Authorization: `Bearer ${createAccessToken({ id, roles: ["user"] })}`,
          "Content-Type": "application/json",
        },
        ...(body && { body: JSON.stringify(body) }),
      });
    const baseLayer = { id: "0", name: "0", color: "#ff8800", width: 3, lineType: "solid" };
    const roads = { ...baseLayer, id: "roads", name: "معابر" };
    const lot = { ...baseLayer, id: "lot", name: "قطعات" };
    const line = {
      id: "same-id",
      layerId: roads.id,
      kind: "line",
      vertices: [
        [51, 35],
        [52, 35],
      ],
    };
    for (const [author, target, layer, features] of [
      [a, image, roads, [line]],
      [owner, image, { ...roads, shared: true }, [line]],
      [b, second, lot, []],
      [outside, external, { ...lot, id: "private" }, []],
    ] as const) {
      const response = await request(author, "drawing", target, {
        revision: 0,
        layers: [baseLayer, layer],
        activeLayerId: layer.id,
        features,
      });
      assert.equal(response.status, 200);
    }
    const catalog = (await (await request(b, "shared-layers")).json()).data;
    assert.deepEqual(
      catalog.sort((x: typeof roads, y: typeof roads) => x.id.localeCompare(y.id)),
      [lot, roads],
    );
    assert.equal((await request(outside, "shared-layers")).status, 404);
    assert.equal((await request(outside, "team-preview")).status, 404);
    assert.equal((await request(b, "team-preview")).status, 403);
    const preview = (await (await request(owner, "team-preview")).json()).data;
    assert.equal(preview.length, 2);
    assert.deepEqual(
      new Set(preview.map((row: { authorId: string }) => row.authorId)),
      new Set([a, owner]),
    );
    assert.equal(preview.filter((row: { mine: boolean }) => row.mine).length, 1);
    assert.ok(preview.every((row: { features: object[] }) => row.features.length === 1));
    assert.ok(!JSON.stringify(preview).includes("phone"));
    const project = "project";
    const state = {
      name: "A",
      zone: 39,
      hemisphere: "N",
      fields: ["محله"],
      boundary: null,
      blocks: [],
      coverage: 100,
      tolerance: 25,
      areaTolerance: 1,
    };
    const config = { config: state, revision: 0 };
    assert.equal((await request(a, project, image, config)).status, 403);
    assert.equal((await request(owner, project, image, config)).status, 200);
    assert.equal((await request(owner, project, image, config)).status, 409);
    assert.equal((await request(outside, project)).status, 404);
    const api = (who: string, suffix: string, body: object = {}, method = "POST") =>
      fetch(base + "/" + image + "/project/" + suffix, {
        method,
        headers: {
          Authorization: "Bearer " + createAccessToken({ id: who, roles: ["user"] }),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    assert.equal((await api(a, "check")).status, 403);
    assert.equal((await api(owner, "check")).status, 200);
    const task = { userId: a, revision: 1, shapeId: line.id, message: "بررسی", edge: 0 };
    assert.equal((await api(b, "notes", task)).status, 403);
    const created = await api(owner, "notes", task);
    assert.equal(created.status, 201);
    const note = (await created.json()).data;
    assert.equal((await (await request(b, project)).json()).data.notes.length, 0);
    assert.equal((await (await request(a, project)).json()).data.notes.length, 1);
    const change = (who: string, state: string) => api(who, "notes", { id: note.id, state }, "PATCH");
    assert.equal((await change(b, "submitted")).status, 403);
    assert.equal((await change(a, "submitted")).status, 409);
    const columns = [{ id: randomUUID(), name: "عرض", type: "number" }];
    const attributes = { [columns[0]!.id]: 0 };
    const boundaryNotes = [{
      key: "39N:50000000000,390000000000:50001000000,390000000000",
      direction: "N", neighbor: "معبر", basis: "unknown",
    }];
    assert.equal(
      (
        await request(a, "drawing", image, {
          revision: 1,
          columns,
          layers: [baseLayer, roads],
          activeLayerId: roads.id,
          features: [
            {
              ...line,
              attributes,
              vertices: [
                [51, 35],
                [51.5, 35],
              ],
            },
            {id:"lot-1", kind:"parcel", vertices:[[51,35],[51.1,35],[51.1,35.1]],boundaryNotes},
          ],
        })
      ).status,
      200,
    );
    const own = (await (await request(a, "drawing")).json()).data;
    const team = (await (await request(owner, "team-preview")).json()).data;
    const version = (await (await request(owner, "project/history/" + a + "/2")).json()).data;
    for (const doc of [own, team.find((item: { authorId: string }) => item.authorId === a), version]) {
      assert.deepEqual(doc.columns, columns);
      assert.deepEqual(doc.features[0].attributes, attributes);
      assert.deepEqual(doc.features[1].boundaryNotes, boundaryNotes);
    }
    const staleClient = { revision: 2, features: [line], layers: [baseLayer, roads], activeLayerId: roads.id };
    assert.equal((await request(a, "drawing", image, staleClient)).status, 409);
    assert.equal((await change(a, "submitted")).status, 200);
    assert.equal((await change(a, "closed")).status, 403);
    assert.equal((await change(owner, "closed")).status, 200);
    assert.equal((await request(b, "project/history/" + a)).status, 403);
    assert.equal((await request(owner, "project/history/" + a + "/1")).status, 200);
    assert.equal((await api(a, "restore", { revision: 2, from: 1 })).status, 200);
    assert.equal((await api(a, "restore", { revision: 2, from: 1 })).status, 409);
    const versions = (await (await request(a, "project/history/" + a)).json()).data;
    assert.deepEqual(
      versions.map((v: { revision: number }) => v.revision),
      [3, 2, 1],
    );
    assert.deepEqual((await (await request(a, "drawing")).json()).data.features, [line]);
    await database.companyMember.delete({ where: { userId: a } });
    assert.equal((await request(a, "shared-layers")).status, 403);
    assert.deepEqual((await (await request(owner, "shared-layers")).json()).data, [lot]);
    assert.equal((await (await request(owner, "team-preview")).json()).data.length, 1);
  },
);
