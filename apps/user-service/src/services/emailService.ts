import { SESClient, SendEmailCommand } from "@aws-sdk/client-ses";

/** The product's name in every email staff get (to-do 16, 1 Jan 2027): people should know the email is genuine. */
export const PRODUCT_NAME = "Chokecherry";

/** The invitation's subject and text. The agency is named when the agency record has a name. */
export function inviteMessage(inviteUrl: string, agencyName?: string) {
  const agency = agencyName?.trim();
  const subject = `You're invited to ${PRODUCT_NAME}`;
  const bodyText = [
    agency ? `You've been invited to ${PRODUCT_NAME} for ${agency}.` : `You've been invited to ${PRODUCT_NAME}.`,
    "",
    "Use this link to set your password. It works once and expires in 48 hours:",
    "",
    inviteUrl,
    "",
    "If you weren't expecting this invitation, you can ignore this email. No account is opened until the link is used.",
    "",
    `${PRODUCT_NAME}`,
    "",
  ].join("\n");
  return { subject, bodyText };
}

export class EmailService {
  private ses: SESClient;
  constructor(region: string, private fromEmail: string) {
    this.ses = new SESClient({ region });
  }

  async sendInvite(to: string, inviteUrl: string, agencyName?: string) {
    const { subject, bodyText } = inviteMessage(inviteUrl, agencyName);
    await this.ses.send(new SendEmailCommand({
      Source: this.fromEmail,
      Destination: { ToAddresses: [to] },
      Message: {
        Subject: { Data: subject },
        Body: { Text: { Data: bodyText } }
      }
    }));
  }
}
