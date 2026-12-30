import express, {
  type Request,
  type Response,
  type NextFunction,
} from "express";
import {
  getAuthenticatedUserId,
  requireAuthentication,
} from "../middlewares/auth.middleware";
import { authRateLimit } from "../middlewares/auth-rate-limit.middleware";
import { PLANS } from "../services/business-plan.service";
import * as company from "../services/company.service";
import { getAdminReports } from "../services/admin-reports.service";
import * as imagery from "../services/spatial-image.service";
import { companyLayers, teamPreview } from "../services/cadastral-team.service";
import * as survey from "../services/survey.service";
import * as drawing from "../services/cadastral-drawing.service";

const router = express.Router();
const handle =
  (operation: (req: Request) => Promise<unknown>, status = 200) =>
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await operation(req);
      res.setHeader("Cache-Control", "no-store");
      res.status(status).json({ success: true, data });
    } catch (error) {
      next(error);
    }
  };
router.get("/plans", (_req, res) => res.json({ success: true, data: PLANS }));
router.use(requireAuthentication);
const projectPath = "/company/spatial-images/:imageId/project";
const imageKey = (req: Request) => company.parseBusinessId(req.params.imageId);
router.get(
  "/company/survey-inbox",
  handle((req) => survey.inbox(getAuthenticatedUserId(req))),
);
router.get(
  projectPath,
  handle((req) => survey.getProject(getAuthenticatedUserId(req), imageKey(req))),
);
router.put(
  projectPath,
  handle((req) => survey.updateProject(getAuthenticatedUserId(req), imageKey(req), req.body)),
);
router.post(
  projectPath + "/notes",
  handle((req) => survey.createNote(getAuthenticatedUserId(req), imageKey(req), req.body), 201),
);
router.patch(
  projectPath + "/notes",
  handle((req) => survey.changeNote(getAuthenticatedUserId(req), imageKey(req), req.body)),
);
router.get(
  projectPath + "/history/:userId",
  handle((req) =>
    survey.history(
      getAuthenticatedUserId(req),
      imageKey(req),
      company.parseBusinessId(req.params.userId),
    ),
  ),
);
router.get(
  projectPath + "/history/:userId/:revision",
  handle((req) =>
    survey.history(
      getAuthenticatedUserId(req),
      imageKey(req),
      company.parseBusinessId(req.params.userId),
      String(req.params.revision),
    ),
  ),
);
router.post(
  projectPath + "/restore",
  handle((req) => survey.restore(getAuthenticatedUserId(req), imageKey(req), req.body)),
);
router.post(
  projectPath + "/check",
  handle((req) => survey.quality(getAuthenticatedUserId(req), imageKey(req))),
);
router.get(
  "/me",
  handle((req) => company.getBusinessContext(getAuthenticatedUserId(req))),
);
router.get(
  "/admin/reports",
  handle((req) => getAdminReports(getAuthenticatedUserId(req), req.query)),
);
router.get(
  "/admin/users/:userId",
  handle((req) =>
    company.getAdminUser(
      getAuthenticatedUserId(req),
      company.parseBusinessId(req.params.userId),
    ),
  ),
);
router.patch(
  "/admin/users/:userId",
  handle((req) =>
    company.updateAdminUser(
      getAuthenticatedUserId(req),
      company.parseBusinessId(req.params.userId),
      req.body,
    ),
  ),
);
router.get(
  "/admin/users",
  handle((req) =>
    company.listPlanUsers(getAuthenticatedUserId(req), req.query),
  ),
);
router.patch(
  "/admin/users/:userId/plan",
  handle((req) =>
    company.assignUserPlan(
      getAuthenticatedUserId(req),
      company.parseBusinessId(req.params.userId),
      req.body?.planCode,
    ),
  ),
);
router.patch(
  "/admin/users/:userId/writer-role",
  handle((req) =>
    company.assignWriterRole(
      getAuthenticatedUserId(req),
      company.parseBusinessId(req.params.userId),
      req.body?.enabled,
    ),
  ),
);
router.get(
  "/company",
  handle((req) => company.getCompanyDashboard(getAuthenticatedUserId(req))),
);
router.get(
  "/company/spatial-images",
  handle((req) => imagery.listSpatialImages(getAuthenticatedUserId(req))),
);
router.get(
  "/company/spatial-images/:imageId/shared-layers",
  handle((req) => companyLayers(getAuthenticatedUserId(req), company.parseBusinessId(req.params.imageId))),
);
router.get(
  "/company/spatial-images/:imageId/team-preview",
  handle((req) => teamPreview(getAuthenticatedUserId(req), company.parseBusinessId(req.params.imageId))),
);
router.get(
  "/company/spatial-images/:imageId/drawing",
  handle((req) => drawing.getCadastralDrawing(
    getAuthenticatedUserId(req), company.parseBusinessId(req.params.imageId),
  )),
);
router.get(
  "/company/spatial-images/:imageId/drawings",
  handle((req) => drawing.listManagedDrawings(
    getAuthenticatedUserId(req), company.parseBusinessId(req.params.imageId),
  )),
);
router.get(
  "/company/spatial-images/:imageId/drawings/:userId",
  handle((req) => drawing.getManagedDrawing(
    getAuthenticatedUserId(req),
    company.parseBusinessId(req.params.imageId),
    company.parseBusinessId(req.params.userId),
  )),
);
router.patch(
  "/company/spatial-images/:imageId/drawings/:userId/review",
  handle((req) => drawing.reviewManagedDrawing(
    getAuthenticatedUserId(req),
    company.parseBusinessId(req.params.imageId),
    company.parseBusinessId(req.params.userId),
    req.body,
  )),
);
router.post(
  "/company/spatial-images/:imageId/drawings/:userId/analyze",
  handle((req) => drawing.analyzeManagedDrawing(
    getAuthenticatedUserId(req),
    company.parseBusinessId(req.params.imageId),
    company.parseBusinessId(req.params.userId),
    req.body,
  ), 201),
);
router.post(
  "/company/spatial-images/:imageId/drawings/:userId/apply-repair",
  handle((req) => drawing.applyManagedDrawingRepair(
    getAuthenticatedUserId(req),
    company.parseBusinessId(req.params.imageId),
    company.parseBusinessId(req.params.userId),
    req.body,
  )),
);
router.post(
  "/company/spatial-images/:imageId/drawing/analyze",
  handle((req) => drawing.analyzeCadastralDraft(
    getAuthenticatedUserId(req), company.parseBusinessId(req.params.imageId), req.body,
  )),
);
router.put(
  "/company/spatial-images/:imageId/drawing",
  handle((req) => drawing.saveCadastralDrawing(
    getAuthenticatedUserId(req), company.parseBusinessId(req.params.imageId), req.body,
  )),
);
router.post(
  "/company/spatial-images/presign",
  handle((req) => imagery.reserveSpatialImage(getAuthenticatedUserId(req), req.body), 201),
);
router.post(
  "/company/spatial-images/:imageId/complete",
  handle((req) => imagery.completeSpatialImage(
    getAuthenticatedUserId(req), company.parseBusinessId(req.params.imageId),
  ), 202),
);
router.get(
  "/company/spatial-images/:imageId/preview",
  handle((req) => imagery.spatialImagePreview(
    getAuthenticatedUserId(req), company.parseBusinessId(req.params.imageId),
  )),
);
router.delete(
  "/company/spatial-images/:imageId",
  handle((req) => imagery.deleteSpatialImage(
    getAuthenticatedUserId(req), company.parseBusinessId(req.params.imageId),
  )),
);
router.patch(
  "/company",
  handle((req) =>
    company.renameCompany(getAuthenticatedUserId(req), req.body?.name),
  ),
);
router.post(
  "/company/lookup",
  authRateLimit(20),
  handle((req) =>
    company.lookupColleague(getAuthenticatedUserId(req), req.body?.phone),
  ),
);
router.post(
  "/company/members",
  handle(
    (req) =>
      company.addColleague(
        getAuthenticatedUserId(req),
        company.parseBusinessId(req.body?.userId),
        req.body?.mode,
      ),
    201,
  ),
);
router.delete(
  "/company/members/:userId",
  handle((req) =>
    company.removeCompanyMember(
      getAuthenticatedUserId(req),
      company.parseBusinessId(req.params.userId),
    ),
  ),
);
router.delete(
  "/company/invitations/:invitationId",
  handle((req) =>
    company.revokeCompanyInvitation(
      getAuthenticatedUserId(req),
      company.parseBusinessId(req.params.invitationId),
    ),
  ),
);
router.post(
  "/invitations/:invitationId/respond",
  handle((req) =>
    company.respondToInvitation(
      getAuthenticatedUserId(req),
      company.parseBusinessId(req.params.invitationId),
      req.body?.action,
    ),
  ),
);
export { router };
