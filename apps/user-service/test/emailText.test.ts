import { inviteMessage } from "../src/services/emailService";

test("the invitation names Chokecherry and, when known, the agency", () => {
  const withAgency = inviteMessage("https://app.example/invite?token=t", "Example Child and Family Services");
  expect(withAgency.subject).toBe("You're invited to Chokecherry");
  expect(withAgency.bodyText).toContain("You've been invited to Chokecherry for Example Child and Family Services.");
  expect(withAgency.bodyText).toContain("https://app.example/invite?token=t");
  expect(withAgency.bodyText).toContain("expires in 48 hours");
  const without = inviteMessage("https://app.example/invite?token=t", "  ");
  expect(without.bodyText).toContain("You've been invited to Chokecherry.");
  expect(without.bodyText).not.toContain(" for ");
});
