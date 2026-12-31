import { FastifyInstance } from "fastify";
import { Env } from "./config/env";
import { healthRoutes } from "./routes/health";
import { authRoutes } from "./routes/auth";
import { mfaRoutes } from "./routes/mfa";
import { usersRoutes } from "./routes/users";
import { authPlugin } from "./middleware/auth";
import { rolesRoutes } from "./routes/roles";
import { accessReviewRoutes } from "./routes/accessReview";

export async function registerRoutes(app: FastifyInstance, opts: { env: Env }) {
  await app.register(healthRoutes);

  // Safety: ensure decorators exist before routes that use them
  if (typeof app.requireRole !== "function") {
    await app.register(authPlugin, { env: opts.env });
  }

  await app.register(authRoutes, { prefix: "/v1/auth", env: opts.env });
  await app.register(mfaRoutes, { prefix: "/v1/mfa", env: opts.env });
  await app.register(usersRoutes, { prefix: "/v1/users", env: opts.env });
  await app.register(rolesRoutes, { prefix: "/v1/roles", env: opts.env });
  // Access review every three months (31 Dec 2026).
  await app.register(accessReviewRoutes, { prefix: "/v1/access-review", env: opts.env });
}

