import { randomUUID } from "crypto";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";

// Access review every three months (owner, 31 Dec 2026; data governance item 5). An admin goes through every user and marks each Keep or Change,
// then signs off; a copy of the list as it stood is kept with the review. Nobody approves their own access: the reviewer's own line waits for a
// different admin, and the review is complete only then. Reviews are never changed afterwards except for that one line, and never deleted.

export const REVIEW_INTERVAL_MONTHS = 3;
const Line = z.object({
  userId: z.string(), email: z.string(), displayName: z.string(), status: z.string(), roles: z.array(z.string()), permissions: z.array(z.string()),
  twoStepEnabled: z.boolean().nullable(), lastSignInAt: z.string().nullable(), flags: z.array(z.string()),
  decision: z.enum(["KEEP", "CHANGE", "AWAITING_OTHER_ADMIN"]), note: z.string().nullable(), decidedBy: z.string().nullable(), decidedAt: z.string().nullable(),
});
export type ReviewLine = z.infer<typeof Line>;
export const ReviewSchema = z.object({
  pk: z.string(), sk: z.string(), reviewId: z.string(), tenantId: z.string(), status: z.enum(["WAITING_SECOND_ADMIN", "COMPLETE"]),
  reviewerId: z.string(), signedOffAt: z.string(), completedAt: z.string().nullable(), note: z.string().nullable(), lines: z.array(Line),
});
export type Review = z.infer<typeof ReviewSchema>;

export class AccessReviewStore {
  private ddb: DynamoDBDocumentClient;
  constructor(region: string, private tableName: string) { this.ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region })); }
  private pk(tenantId: string) { return "TENANT#" + tenantId; }

  /** Newest first. */
  async list(tenantId: string, limit = 10): Promise<Review[]> {
    const out = await this.ddb.send(new QueryCommand({ TableName: this.tableName, KeyConditionExpression: "pk = :pk AND begins_with(sk, :prefix)",
      ExpressionAttributeValues: { ":pk": this.pk(tenantId), ":prefix": "ACCESSREVIEW#" }, ScanIndexForward: false, Limit: limit, ConsistentRead: true }));
    return (out.Items || []).map(item => ReviewSchema.parse(item));
  }
  async get(tenantId: string, reviewId: string): Promise<Review | null> {
    const index = await this.ddb.send(new GetCommand({ TableName: this.tableName, Key: { pk: this.pk(tenantId), sk: "ACCESSREVIEWID#" + reviewId }, ConsistentRead: true }));
    if (!index.Item) return null;
    const out = await this.ddb.send(new GetCommand({ TableName: this.tableName, Key: { pk: this.pk(tenantId), sk: String(index.Item.reviewSk) }, ConsistentRead: true }));
    return out.Item ? ReviewSchema.parse(out.Item) : null;
  }
  async create(tenantId: string, reviewerId: string, lines: ReviewLine[], note: string | null): Promise<Review> {
    const signedOffAt = new Date().toISOString(); const reviewId = randomUUID();
    const pending = lines.some(line => line.decision === "AWAITING_OTHER_ADMIN");
    const review: Review = { pk: this.pk(tenantId), sk: "ACCESSREVIEW#" + signedOffAt + "#" + reviewId, reviewId, tenantId, status: pending ? "WAITING_SECOND_ADMIN" : "COMPLETE",
      reviewerId, signedOffAt, completedAt: pending ? null : signedOffAt, note, lines };
    await this.ddb.send(new PutCommand({ TableName: this.tableName, Item: review, ConditionExpression: "attribute_not_exists(pk)" }));
    await this.ddb.send(new PutCommand({ TableName: this.tableName, Item: { pk: review.pk, sk: "ACCESSREVIEWID#" + reviewId, reviewSk: review.sk }, ConditionExpression: "attribute_not_exists(pk)" }));
    return review;
  }
  /** A different admin decides the reviewer's own line; the review is then complete. */
  async decideReviewerLine(review: Review, actorId: string, decision: "KEEP" | "CHANGE", note: string | null): Promise<Review> {
    const now = new Date().toISOString();
    const lines = review.lines.map(line => line.userId === review.reviewerId && line.decision === "AWAITING_OTHER_ADMIN"
      ? { ...line, decision, note, decidedBy: actorId, decidedAt: now } : line);
    await this.ddb.send(new UpdateCommand({ TableName: this.tableName, Key: { pk: review.pk, sk: review.sk },
      UpdateExpression: "SET #lines = :lines, #status = :complete, completedAt = :now", ConditionExpression: "#status = :waiting",
      ExpressionAttributeNames: { "#lines": "lines", "#status": "status" }, ExpressionAttributeValues: { ":lines": lines, ":complete": "COMPLETE", ":now": now, ":waiting": "WAITING_SECOND_ADMIN" } }));
    return { ...review, lines, status: "COMPLETE", completedAt: now };
  }
}

/** When the next review is due: three months after the last complete one, or now if there has never been one. */
export function nextDue(reviews: Review[]) {
  const last = reviews.find(review => review.status === "COMPLETE");
  if (!last) return null;
  const due = new Date(last.completedAt ?? last.signedOffAt);
  due.setUTCMonth(due.getUTCMonth() + REVIEW_INTERVAL_MONTHS);
  return due.toISOString();
}
