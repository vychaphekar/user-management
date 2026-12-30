import {
  CognitoIdentityProviderClient,
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminGetUserCommand,
  AdminUpdateUserAttributesCommand,
  ListUsersCommand,
  AdminResetUserPasswordCommand,
  AdminSetUserPasswordCommand,
  AdminSetUserMFAPreferenceCommand,
  AdminUserGlobalSignOutCommand,
  SignUpCommand,
  ConfirmSignUpCommand,
  ResendConfirmationCodeCommand,
  ForgotPasswordCommand,
  ConfirmForgotPasswordCommand,
  AssociateSoftwareTokenCommand,
  VerifySoftwareTokenCommand,
  SetUserMFAPreferenceCommand,
  InitiateAuthCommand,
  GetUserCommand,
  RevokeTokenCommand,
  RespondToAuthChallengeCommand
} from "@aws-sdk/client-cognito-identity-provider";
import type { AdminCreateUserCommandInput } from "@aws-sdk/client-cognito-identity-provider";

export class CognitoIdp {
  private client: CognitoIdentityProviderClient;

  constructor(region: string) {
    this.client = new CognitoIdentityProviderClient({ region });
  }

  adminCreateUserSuppressed(input: AdminCreateUserCommandInput) {
    return this.client.send(
      new AdminCreateUserCommand({
        ...input,
        // ensure suppressed even if caller forgets it
        MessageAction: "SUPPRESS"
      })
    );
  }

  getCurrentUser(accessToken: string) {
    return this.client.send(new GetUserCommand({ AccessToken: accessToken }));
  }

  revokeToken(clientId: string, token: string) {
    return this.client.send(new RevokeTokenCommand({ ClientId: clientId, Token: token }));
  }

  associateForChallenge(session: string) { return this.client.send(new AssociateSoftwareTokenCommand({ Session: session })); }
  verifyForChallenge(session: string, code: string) { return this.client.send(new VerifySoftwareTokenCommand({ Session: session, UserCode: code })); }
  finishMfaSetup(clientId: string, session: string, username: string) {
    return this.client.send(new RespondToAuthChallengeCommand({ ClientId: clientId, ChallengeName: "MFA_SETUP", Session: session, ChallengeResponses: { USERNAME: username } }));
  }
  respondToChallenge(clientId: string, challenge: "SOFTWARE_TOKEN_MFA" | "SMS_MFA" | "NEW_PASSWORD_REQUIRED", session: string, username: string, answer: string) {
    const field = challenge === "NEW_PASSWORD_REQUIRED" ? "NEW_PASSWORD" : challenge === "SMS_MFA" ? "SMS_MFA_CODE" : "SOFTWARE_TOKEN_MFA_CODE";
    return this.client.send(new RespondToAuthChallengeCommand({ ClientId: clientId, ChallengeName: challenge, Session: session, ChallengeResponses: { USERNAME: username, [field]: answer } }));
  }

  listUsers(userPoolId: string, limit = 20, paginationToken?: string) {
    return this.client.send(new ListUsersCommand({ UserPoolId: userPoolId, Limit: limit, PaginationToken: paginationToken }));
  }

  getUser(userPoolId: string, username: string) {
    return this.client.send(new AdminGetUserCommand({ UserPoolId: userPoolId, Username: username }));
  }

  createUser(userPoolId: string, email: string, tempPassword?: string) {
    return this.client.send(new AdminCreateUserCommand({
      UserPoolId: userPoolId,
      Username: email,
      TemporaryPassword: tempPassword,
      UserAttributes: [
        { Name: "email", Value: email },
        { Name: "email_verified", Value: "true" }
      ]
    }));
  }

  updateUser(userPoolId: string, username: string, attrs: Record<string, string>) {
    return this.client.send(new AdminUpdateUserAttributesCommand({
      UserPoolId: userPoolId,
      Username: username,
      UserAttributes: Object.entries(attrs).map(([Name, Value]) => ({ Name, Value }))
    }));
  }

  deleteUser(userPoolId: string, username: string) {
    return this.client.send(new AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: username }));
  }

  enableUser(userPoolId: string, username: string) {
    return this.client.send(new AdminEnableUserCommand({ UserPoolId: userPoolId, Username: username }));
  }

  disableUser(userPoolId: string, username: string) {
    return this.client.send(new AdminDisableUserCommand({ UserPoolId: userPoolId, Username: username }));
  }

  /** Two-step sign-in reset (30 Dec 2026): turns the user's authenticator off so they set it up again at next sign-in. */
  adminResetTotp(userPoolId: string, username: string) {
    return this.client.send(new AdminSetUserMFAPreferenceCommand({ UserPoolId: userPoolId, Username: username, SoftwareTokenMfaSettings: { Enabled: false, PreferredMfa: false } }));
  }

  /** Ends every session the user has, so a lost phone or stolen session stops working. */
  adminSignOutEverywhere(userPoolId: string, username: string) {
    return this.client.send(new AdminUserGlobalSignOutCommand({ UserPoolId: userPoolId, Username: username }));
  }

  resetPassword(userPoolId: string, username: string) {
    return this.client.send(new AdminResetUserPasswordCommand({ UserPoolId: userPoolId, Username: username }));
  }

  adminSetUserPasswordPermanent(userPoolId: string, username: string, password: string) {
    return this.client.send(
      new AdminSetUserPasswordCommand({
        UserPoolId: userPoolId,
        Username: username,
        Password: password,
        Permanent: true
      })
    );
  }

  signUp(appClientId: string, email: string, password: string, attrs: Record<string, string>) {
    return this.client.send(new SignUpCommand({
      ClientId: appClientId,
      Username: email,
      Password: password,
      UserAttributes: Object.entries(attrs).map(([Name, Value]) => ({ Name, Value }))
    }));
  }

  confirmSignUp(appClientId: string, email: string, code: string) {
    return this.client.send(new ConfirmSignUpCommand({ ClientId: appClientId, Username: email, ConfirmationCode: code }));
  }

  resendCode(appClientId: string, email: string) {
    return this.client.send(new ResendConfirmationCodeCommand({ ClientId: appClientId, Username: email }));
  }

  forgotPassword(appClientId: string, email: string) {
    return this.client.send(new ForgotPasswordCommand({ ClientId: appClientId, Username: email }));
  }

  confirmForgotPassword(appClientId: string, email: string, code: string, newPassword: string) {
    return this.client.send(new ConfirmForgotPasswordCommand({
      ClientId: appClientId,
      Username: email,
      ConfirmationCode: code,
      Password: newPassword
    }));
  }

  associateSoftwareToken(accessToken: string) {
    return this.client.send(new AssociateSoftwareTokenCommand({ AccessToken: accessToken }));
  }

  verifySoftwareToken(accessToken: string, userCode: string, friendlyName?: string) {
    return this.client.send(new VerifySoftwareTokenCommand({
      AccessToken: accessToken,
      UserCode: userCode,
      FriendlyDeviceName: friendlyName
    }));
  }

  setTotpMfa(accessToken: string, enabled: boolean) {
    return this.client.send(new SetUserMFAPreferenceCommand({
      AccessToken: accessToken,
      SoftwareTokenMfaSettings: { Enabled: enabled, PreferredMfa: enabled }
    }));
  }

  loginUserPassword(appClientId: string, email: string, password: string) {
    return this.client.send(new InitiateAuthCommand({
      ClientId: appClientId,
      AuthFlow: "USER_PASSWORD_AUTH",
      AuthParameters: {
        USERNAME: email,
        PASSWORD: password
      }
    }));
  }

  refreshSession(appClientId: string, refreshToken: string) {
    return this.client.send(new InitiateAuthCommand({
      ClientId: appClientId,
      AuthFlow: "REFRESH_TOKEN_AUTH",
      AuthParameters: {
        REFRESH_TOKEN: refreshToken
      }
    }));
  }

  respondToNewPasswordChallenge(appClientId: string, email: string, newPassword: string, session: string) {
    return this.client.send(new RespondToAuthChallengeCommand({
      ClientId: appClientId,
      ChallengeName: "NEW_PASSWORD_REQUIRED",
      Session: session,
      ChallengeResponses: {
        USERNAME: email,
        NEW_PASSWORD: newPassword
      }
    }));
  }
}
