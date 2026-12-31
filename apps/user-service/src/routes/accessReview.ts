import { FastifyPluginAsync } from "fastify";
import { Env } from "../config/env";
import { accessReviewHandlers } from "../handlers/accessReviewHandlers";

/** Access review every three months (owner, 31 Dec 2026): administrators only. */
export const accessReviewRoutes: FastifyPluginAsync<{ env: Env }> = async (app, opts) => {
  const h = accessReviewHandlers(opts.env);
  const admin = { preHandler: [app.requireAuth, app.requireRole("admin")] };
  app.get("/", admin, (req, reply) => h.current(req, reply));
  app.post("/", admin, (req, reply) => h.signOff(req, reply));
  app.get("/:reviewId", admin, (req, reply) => h.get(req, reply));
  app.post("/:reviewId/reviewer-line", admin, (req, reply) => h.reviewerLine(req, reply));
};
