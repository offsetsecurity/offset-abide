import type { UserRole } from "./session.js";
import { HttpError } from "../lib/errors.js";

/**
 * Recording that something was approved or accepted is an administrator's job.
 * A contributor keeps the registers up to date; saying who decided is not
 * keeping them up to date.
 *
 * Judged on what changes, not on what is sent: the screens send a whole record
 * back, so an unchanged "Approved" from a contributor is not an approval.
 */
type Fields = Record<string, unknown>;

const text = (v: unknown): string => (v === null || v === undefined ? "" : String(v));

/** `body` uses the request's names; `existing` the database row's, or nothing for a new record. */
function changes(body: Fields, existing: Fields | undefined, name: string, column: string): boolean {
  return body[name] !== undefined && text(body[name]) !== text(existing?.[column]) && text(body[name]) !== "";
}

const refuse = (what: string): never => {
  throw new HttpError(403, `Only an administrator can ${what}.`);
};

export function checkPolicyApproval(role: UserRole, body: Fields, existing?: Fields): void {
  if (role === "admin") return;
  const newlyApproved = body["status"] === "Approved" && existing?.["status"] !== "Approved";
  if (newlyApproved || changes(body, existing, "approver", "approver") || changes(body, existing, "approvalDate", "approval_date")) {
    refuse("record that a policy is approved");
  }
  const stays = text(body["status"] ?? existing?.["status"]) === "Approved";
  if (existing && stays && changes(body, existing, "version", "version")) {
    refuse("keep a new version of a policy marked Approved. Set it to Draft or In Review");
  }
}

export function checkRiskAcceptance(role: UserRole, body: Fields, existing?: Fields): void {
  if (role === "admin") return;
  const newlyAccepted = body["status"] === "Accepted" && existing?.["status"] !== "Accepted";
  if (newlyAccepted || changes(body, existing, "acceptedBy", "accepted_by") || changes(body, existing, "acceptedDate", "accepted_date")) {
    refuse("record that a risk is accepted");
  }
}
