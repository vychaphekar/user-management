// Two-step sign-in reset and status (security plan, 30 Dec 2026).
import { FastifyInstance } from "fastify";
import { buildServer } from "../src/server";
import { Env } from "../src/config/env";
import { TenantRegistry } from "../src/services/tenantRegistry";
import { ProfileStore, UserProfile } from "../src/services/profileStore";
import { CognitoIdp } from "../src/services/cognitoIdp";
import { JwtValidator } from "../src/services/jwtValidator";
import { RoleStore } from "../src/services/roleStore";

const env: Env = { PORT: "3000", AWS_REGION: "us-east-1", TENANT_TABLE_NAME: "tenants", PROFILE_TABLE_NAME: "profiles", DEFAULT_USER_POOL_ID: "pool", DEFAULT_USER_POOL_ISSUER: "https://issuer.example", DEFAULT_APP_CLIENT_ID: "client", LOG_LEVEL: "silent", INVITE_TABLE_NAME: "invites", INVITE_JWT_SECRET: "test-only-secret-not-for-deployment", SES_FROM_EMAIL: "test@example.com" };
const headers = { host: "alpha.api.evanyaconsulting.com", origin: "https://app.example.com", authorization: "Bearer token" };
const admin: UserProfile = { pk: "TENANT#t1", sk: "USER#admin", userId: "admin", tenantId: "t1", email: "admin@example.com", roles: ["admin"], status: "ACTIVE", displayName: "Admin", version: 1, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
const target: UserProfile = { ...admin, sk: "USER#target", userId: "target", email: "target@example.com", roles: ["field_worker"], displayName: "Target", version: 4 };
let app: FastifyInstance;
let reset: jest.SpyInstance;
let signOut: jest.SpyInstance;
let getUser: jest.SpyInstance;
beforeEach(async () => {
  jest.spyOn(TenantRegistry.prototype, "getTenant").mockResolvedValue({ pk: "TENANT#alpha", tenantId: "t1", tenantSlug: "alpha", status: "ACTIVE", isolationMode: "LOGICAL", uiBaseUrl: headers.origin });
  jest.spyOn(JwtValidator.prototype, "verify").mockResolvedValue({ sub: "admin", client_id: "client", token_use: "access" });
  jest.spyOn(CognitoIdp.prototype, "getCurrentUser").mockResolvedValue({ $metadata: {}, Username: "admin", UserAttributes: [{ Name: "sub", Value: "admin" }] });
  jest.spyOn(ProfileStore.prototype, "get").mockImplementation(async (_tenant, id) => id === "admin" ? { ...admin } : id === "target" ? { ...target } : null);
  jest.spyOn(ProfileStore.prototype, "history").mockResolvedValue([]);
  jest.spyOn(ProfileStore.prototype, "update").mockResolvedValue({ ...target, version: 5 });
  jest.spyOn(RoleStore.prototype, "get").mockResolvedValue({ version: 0, roles: [] });
  reset = jest.spyOn(CognitoIdp.prototype, "adminResetTotp").mockResolvedValue({ $metadata: {} });
  signOut = jest.spyOn(CognitoIdp.prototype, "adminSignOutEverywhere").mockResolvedValue({ $metadata: {} });
  getUser = jest.spyOn(CognitoIdp.prototype, "getUser").mockResolvedValue({ $metadata: {}, Username: "target", UserMFASettingList: ["SOFTWARE_TOKEN_MFA"] });
  app = await buildServer(env);
});
afterEach(async () => { await app?.close(); jest.restoreAllMocks(); });

test("an administrator resets another user's two-step sign-in, signs them out everywhere, and it is recorded", async () => {
  const res = await app.inject({ method: "POST", url: "/v1/users/target/reset-two-step", headers, payload: { version: 4 } });
  expect(res.statusCode).toBe(200);
  expect(res.json().user.twoStepEnabled).toBe(false);
  expect(reset).toHaveBeenCalledWith("pool", "target@example.com");
  expect(signOut).toHaveBeenCalledWith("pool", "target@example.com");
  expect(ProfileStore.prototype.update).toHaveBeenCalledWith("t1", "target", {}, 4, "admin", "TWO_STEP_RESET");
});

test("nobody resets their own two-step sign-in", async () => {
  const res = await app.inject({ method: "POST", url: "/v1/users/admin/reset-two-step", headers, payload: { version: 1 } });
  expect(res.statusCode).toBe(403);
  expect(reset).not.toHaveBeenCalled();
});

test("a stale version or an inactive user is refused", async () => {
  expect((await app.inject({ method: "POST", url: "/v1/users/target/reset-two-step", headers, payload: { version: 3 } })).statusCode).toBe(409);
  jest.mocked(ProfileStore.prototype.get).mockImplementation(async (_tenant, id) => id === "admin" ? { ...admin } : { ...target, status: "DISABLED" });
  expect((await app.inject({ method: "POST", url: "/v1/users/target/reset-two-step", headers, payload: { version: 4 } })).statusCode).toBe(409);
  expect(reset).not.toHaveBeenCalled();
});

test("a user of another agency is not found", async () => {
  expect((await app.inject({ method: "POST", url: "/v1/users/elsewhere/reset-two-step", headers, payload: { version: 1 } })).statusCode).toBe(404);
  expect(reset).not.toHaveBeenCalled();
});

test("the user record shows whether two-step sign-in is set up, or unknown when the identity service can't say", async () => {
  expect((await app.inject({ method: "GET", url: "/v1/users/target", headers })).json().user.twoStepEnabled).toBe(true);
  getUser.mockResolvedValue({ $metadata: {}, Username: "target" });
  expect((await app.inject({ method: "GET", url: "/v1/users/target", headers })).json().user.twoStepEnabled).toBe(false);
  getUser.mockRejectedValue(new Error("down"));
  const res = await app.inject({ method: "GET", url: "/v1/users/target", headers });
  expect(res.statusCode).toBe(200);
  expect(res.json().user.twoStepEnabled).toBeNull();
});
