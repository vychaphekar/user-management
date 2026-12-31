// Access review every three months (owner, 31 Dec 2026).
import { FastifyInstance } from "fastify";
import { buildServer } from "../src/server";
import { Env } from "../src/config/env";
import { TenantRegistry } from "../src/services/tenantRegistry";
import { ProfileStore, UserProfile } from "../src/services/profileStore";
import { CognitoIdp } from "../src/services/cognitoIdp";
import { JwtValidator } from "../src/services/jwtValidator";
import { RoleStore } from "../src/services/roleStore";
import { AccessReviewStore, nextDue, Review } from "../src/services/accessReviewStore";

const env: Env = { PORT: "3000", AWS_REGION: "us-east-1", TENANT_TABLE_NAME: "tenants", PROFILE_TABLE_NAME: "profiles", DEFAULT_USER_POOL_ID: "pool", DEFAULT_USER_POOL_ISSUER: "https://issuer.example", DEFAULT_APP_CLIENT_ID: "client", LOG_LEVEL: "silent", INVITE_TABLE_NAME: "invites", INVITE_JWT_SECRET: "test-only-secret-not-for-deployment", SES_FROM_EMAIL: "test@example.com" };
const headers = { host: "alpha.api.evanyaconsulting.com", origin: "https://app.example.com", authorization: "Bearer token" };
const old = new Date(Date.now() - 90 * 86_400_000).toISOString();
const base = { tenantId: "t1", status: "ACTIVE" as const, version: 1, createdAt: old, updatedAt: old };
const admin: UserProfile = { ...base, pk: "TENANT#t1", sk: "USER#admin", userId: "admin", email: "admin@example.com", roles: ["admin"], displayName: "Ada Admin", lastSignInAt: new Date().toISOString() };
const admin2: UserProfile = { ...admin, sk: "USER#admin2", userId: "admin2", email: "admin2@example.com", displayName: "Bo Admin" };
const worker: UserProfile = { ...base, pk: "TENANT#t1", sk: "USER#worker", userId: "worker", email: "worker@example.com", roles: ["field_worker"], displayName: "Cy Worker" };
let app: FastifyInstance;
let signedIn = "admin";
let saved: Review[] = [];
beforeEach(async () => {
  saved = [];
  jest.spyOn(TenantRegistry.prototype, "getTenant").mockResolvedValue({ pk: "TENANT#alpha", tenantId: "t1", tenantSlug: "alpha", status: "ACTIVE", isolationMode: "LOGICAL", uiBaseUrl: headers.origin });
  jest.spyOn(JwtValidator.prototype, "verify").mockImplementation(async () => ({ sub: signedIn, client_id: "client", token_use: "access" }));
  jest.spyOn(CognitoIdp.prototype, "getCurrentUser").mockImplementation(async () => ({ $metadata: {}, Username: signedIn, UserAttributes: [{ Name: "sub", Value: signedIn }] }));
  jest.spyOn(ProfileStore.prototype, "get").mockImplementation(async (_tenant, id) => [admin, admin2, worker].find(user => user.userId === id) ?? null);
  jest.spyOn(ProfileStore.prototype, "listAll").mockResolvedValue([admin, admin2, worker]);
  jest.spyOn(RoleStore.prototype, "get").mockResolvedValue({ version: 0, roles: [] });
  jest.spyOn(CognitoIdp.prototype, "getUser").mockImplementation(async (_pool, email) => ({ $metadata: {}, Username: email, UserMFASettingList: email === "admin@example.com" ? ["SOFTWARE_TOKEN_MFA"] : [] }));
  jest.spyOn(AccessReviewStore.prototype, "list").mockImplementation(async () => [...saved].reverse());
  jest.spyOn(AccessReviewStore.prototype, "create").mockImplementation(async (tenantId, reviewerId, lines, note) => {
    const pending = lines.some(line => line.decision === "AWAITING_OTHER_ADMIN");
    const review: Review = { pk: "p", sk: "s", reviewId: "11111111-1111-4111-8111-111111111111", tenantId, status: pending ? "WAITING_SECOND_ADMIN" : "COMPLETE", reviewerId,
      signedOffAt: new Date().toISOString(), completedAt: pending ? null : new Date().toISOString(), note, lines };
    saved.push(review); return review;
  });
  jest.spyOn(AccessReviewStore.prototype, "get").mockImplementation(async () => saved[0] ?? null);
  app = await buildServer(env);
});
afterEach(async () => { await app?.close(); jest.restoreAllMocks(); signedIn = "admin"; });

test("the list shows every user with roles, two-step, last sign-in and what to look at; a first review is due now", async () => {
  const res = await app.inject({ method: "GET", url: "/v1/access-review", headers });
  expect(res.statusCode).toBe(200);
  const body = res.json();
  expect(body.overdue).toBe(true);
  expect(body.nextDueAt).toBeNull();
  const byId = Object.fromEntries(body.users.map((user: { userId: string }) => [user.userId, user]));
  expect(byId.admin).toMatchObject({ twoStepEnabled: true, flags: [] });
  expect(byId.admin2.flags).toEqual(expect.arrayContaining(["ADMIN_WITHOUT_TWO_STEP"]));
  expect(byId.worker.flags).toEqual(expect.arrayContaining(["NO_SIGN_IN_60_DAYS"]));
  expect(byId.worker.permissions).toContain("incidents.read");
});

test("only admins see it", async () => {
  signedIn = "worker";
  expect((await app.inject({ method: "GET", url: "/v1/access-review", headers })).statusCode).toBe(403);
});

test("signing off needs every other user decided; nobody decides their own line, which waits for another admin", async () => {
  expect((await app.inject({ method: "POST", url: "/v1/access-review", headers, payload: { decisions: [{ userId: "worker", decision: "KEEP" }] } })).statusCode).toBe(400);
  expect((await app.inject({ method: "POST", url: "/v1/access-review", headers,
    payload: { decisions: [{ userId: "admin", decision: "KEEP" }, { userId: "admin2", decision: "KEEP" }, { userId: "worker", decision: "KEEP" }] } })).statusCode).toBe(403);
  const signed = await app.inject({ method: "POST", url: "/v1/access-review", headers,
    payload: { decisions: [{ userId: "admin2", decision: "KEEP" }, { userId: "worker", decision: "CHANGE", note: "Remove; left in November" }] } });
  expect(signed.statusCode).toBe(201);
  const review = signed.json().review;
  expect(review.status).toBe("WAITING_SECOND_ADMIN");
  expect(review.lines.find((line: { userId: string }) => line.userId === "admin").decision).toBe("AWAITING_OTHER_ADMIN");
  // Still due until another admin decides the reviewer's line.
  expect((await app.inject({ method: "GET", url: "/v1/access-review", headers })).json()).toMatchObject({ overdue: true, waiting: review.reviewId });
  // The reviewer can't decide it.
  jest.spyOn(AccessReviewStore.prototype, "decideReviewerLine").mockImplementation(async (r, actorId, decision) =>
    ({ ...r, status: "COMPLETE", completedAt: new Date().toISOString(), lines: r.lines.map(line => line.userId === r.reviewerId ? { ...line, decision, decidedBy: actorId } : line) }));
  expect((await app.inject({ method: "POST", url: `/v1/access-review/${review.reviewId}/reviewer-line`, headers, payload: { decision: "KEEP" } })).statusCode).toBe(403);
  signedIn = "admin2";
  const done = await app.inject({ method: "POST", url: `/v1/access-review/${review.reviewId}/reviewer-line`, headers, payload: { decision: "KEEP" } });
  expect(done.statusCode).toBe(200);
  expect(done.json().review).toMatchObject({ status: "COMPLETE" });
});

test("the next review is due three months after the last complete one", () => {
  const completedAt = "2026-12-31T10:00:00.000Z";
  const review = { status: "COMPLETE", completedAt, signedOffAt: completedAt } as Review;
  expect(nextDue([review])).toBe("2027-03-31T10:00:00.000Z");
  expect(nextDue([{ ...review, status: "WAITING_SECOND_ADMIN", completedAt: null }])).toBeNull();
});
