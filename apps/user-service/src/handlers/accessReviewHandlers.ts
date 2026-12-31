import { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { Env } from "../config/env";
import { CognitoIdp } from "../services/cognitoIdp";
import { ProfileStore, UserProfile } from "../services/profileStore";
import { AccessReviewStore, nextDue, ReviewLine } from "../services/accessReviewStore";
import { effectivePermissions } from "../services/roleStore";

const INACTIVE_DAYS = 60;
const Decision = z.object({ userId: z.string().min(1).max(128), decision: z.enum(["KEEP", "CHANGE"]), note: z.string().trim().max(500).nullish() }).strict();
const SignOff = z.object({ decisions: z.array(Decision).max(1000), note: z.string().trim().max(1000).nullish() }).strict();
const ReviewerLine = z.object({ decision: z.enum(["KEEP", "CHANGE"]), note: z.string().trim().max(500).nullish() }).strict();
const Params = z.object({ reviewId: z.string().uuid() });

/** Access review every three months (owner, 31 Dec 2026). Administrators only. */
export function accessReviewHandlers(env: Env) {
  const idp = new CognitoIdp(env.AWS_REGION);
  const profiles = (req: FastifyRequest) => new ProfileStore(env.AWS_REGION, req.tenant.profileTableName);
  const reviews = (req: FastifyRequest) => new AccessReviewStore(env.AWS_REGION, req.tenant.profileTableName);
  const actor = (req: FastifyRequest) => { if (!req.user) throw req.server.httpErrors.unauthorized(); return req.user.userId; };

  async function twoStep(req: FastifyRequest, profile: UserProfile) {
    if (profile.status !== "ACTIVE") return null;
    try { return (await idp.getUser(req.tenant.cognitoUserPoolId, profile.email)).UserMFASettingList?.includes("SOFTWARE_TOKEN_MFA") ?? false; }
    catch { return null; }
  }
  /** Every user as they stand now, with what to look at. */
  async function currentLines(req: FastifyRequest) {
    const users = await profiles(req).listAll(req.tenant.tenantId);
    const now = Date.now();
    const lines: Omit<ReviewLine, "decision" | "note" | "decidedBy" | "decidedAt">[] = [];
    // A few at a time, so a large agency doesn't flood the identity service.
    for (let i = 0; i < users.length; i += 10) {
      const batch = await Promise.all(users.slice(i, i + 10).map(async user => {
        const permissions = effectivePermissions(user.roles, req.roleCatalog!);
        const twoStepEnabled = await twoStep(req, user);
        const flags: string[] = [];
        const last = user.lastSignInAt ? Date.parse(user.lastSignInAt) : null;
        if (user.status === "ACTIVE" && (last === null ? now - Date.parse(user.createdAt) : now - last) > INACTIVE_DAYS * 86_400_000) flags.push("NO_SIGN_IN_60_DAYS");
        if (user.roles.includes("admin") && twoStepEnabled === false) flags.push("ADMIN_WITHOUT_TWO_STEP");
        if (user.status === "INVITED" && (!user.inviteExpiresAt || user.inviteExpiresAt * 1000 < now)) flags.push("INVITE_NOT_ACCEPTED");
        if (user.status === "DISABLED") flags.push("DISABLED");
        return { userId: user.userId, email: user.email, displayName: user.displayName || "", status: user.status, roles: user.roles, permissions,
          twoStepEnabled, lastSignInAt: user.lastSignInAt ?? null, flags };
      }));
      lines.push(...batch);
    }
    return lines.sort((a, b) => a.displayName.localeCompare(b.displayName) || a.email.localeCompare(b.email));
  }

  return {
    async current(req: FastifyRequest, reply: FastifyReply) {
      const [users, past] = await Promise.all([currentLines(req), reviews(req).list(req.tenant.tenantId)]);
      const due = nextDue(past);
      return reply.send({
        users, reviews: past.map(({ pk: _pk, sk: _sk, lines, ...rest }) => ({ ...rest, users: lines.length, changes: lines.filter(line => line.decision === "CHANGE").length })),
        nextDueAt: due, overdue: due === null || Date.parse(due) <= Date.now(),
        waiting: past.find(review => review.status === "WAITING_SECOND_ADMIN")?.reviewId ?? null,
      });
    },
    async signOff(req: FastifyRequest, reply: FastifyReply) {
      const body = SignOff.parse(req.body); const reviewer = actor(req);
      const users = await currentLines(req);
      const decided = new Map(body.decisions.map(decision => [decision.userId, decision]));
      const missing = users.filter(user => user.userId !== reviewer && !decided.has(user.userId));
      if (missing.length) throw req.server.httpErrors.badRequest(`Mark every user Keep or Change before signing off (${missing.length} left)`);
      if (decided.has(reviewer)) throw req.server.httpErrors.forbidden("You can't approve your own access. Another admin decides your line.");
      const now = new Date().toISOString();
      const lines: ReviewLine[] = users.map(user => {
        if (user.userId === reviewer) return { ...user, decision: "AWAITING_OTHER_ADMIN", note: null, decidedBy: null, decidedAt: null };
        const decision = decided.get(user.userId)!;
        return { ...user, decision: decision.decision, note: decision.note || null, decidedBy: reviewer, decidedAt: now };
      });
      const review = await reviews(req).create(req.tenant.tenantId, reviewer, lines, body.note || null);
      const { pk: _pk, sk: _sk, ...rest } = review;
      return reply.code(201).send({ review: rest });
    },
    async get(req: FastifyRequest, reply: FastifyReply) {
      const { reviewId } = Params.parse(req.params);
      const review = await reviews(req).get(req.tenant.tenantId, reviewId);
      if (!review) throw req.server.httpErrors.notFound("Review not found");
      const { pk: _pk, sk: _sk, ...rest } = review;
      return reply.send({ review: rest });
    },
    async reviewerLine(req: FastifyRequest, reply: FastifyReply) {
      const { reviewId } = Params.parse(req.params); const body = ReviewerLine.parse(req.body); const who = actor(req);
      const review = await reviews(req).get(req.tenant.tenantId, reviewId);
      if (!review) throw req.server.httpErrors.notFound("Review not found");
      if (review.status !== "WAITING_SECOND_ADMIN") throw req.server.httpErrors.conflict("This review is already complete");
      if (review.reviewerId === who) throw req.server.httpErrors.forbidden("You can't approve your own access. Another admin decides your line.");
      const done = await reviews(req).decideReviewerLine(review, who, body.decision, body.note || null);
      const { pk: _pk, sk: _sk, ...rest } = done;
      return reply.send({ review: rest });
    },
  };
}
