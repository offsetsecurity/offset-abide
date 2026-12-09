import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { randomBytes, randomUUID } from "node:crypto";
import { query } from "../db/pool.js";
import { nowIso } from "../lib/time.js";
import { hashPassword, needsRehash, validatePasswordStrength, verifyPassword } from "../auth/password.js";
import {
  afterPasswordChange, createSession, destroySession, type SessionUser, type UserRole,
} from "../auth/session.js";
import { requireAuth, isAdmin, canRead } from "../auth/rbac.js";
import { audit, auditAnonymous } from "../audit/audit.js";
import { noteSignIn } from "../lib/signin-log.js";
import { badRequest, HttpError } from "../lib/errors.js";
import { loadSmtp, verifySmtp, whyNotSendable } from "../mail/mailer.js";
import {
  issuedInLastHour, issueTemporaryPassword, MAX_PER_HOUR, spendAll, TEMPORARY_MINUTES,
  useTemporaryPassword,
} from "../auth/temporary.js";
import { ownPasswordChanged, temporaryPassword } from "../mail/notify.js";
import {
  ADDRESS_MAX_FAILED, ADDRESS_WINDOW_MINUTES, ADDRESS_ACCOUNT_MAX_FAILED, addressFull, beingChecked, checkingStarted, clearPairs, noteAddressFailure, notePairFailure, pairFailures,
} from "../auth/address-limit.js";

const MAX_FAILED = ADDRESS_ACCOUNT_MAX_FAILED;
/**
 * Wrong passwords from all addresses together before the account itself locks:
 * the backstop against guessing spread over many addresses. It takes ten of
 * them, each stopping at five.
 */
const ACCOUNT_MAX_FAILED = 50;
const LOCK_MINUTES = 15;

/**
 * A hash of a password nobody knows, made once with the same settings as real
 * ones, so checking against it costs what checking a real account costs.
 */
let standIn: Promise<string> | undefined;
const standInHash = (): Promise<string> =>
  (standIn ??= hashPassword(randomBytes(24).toString("base64url")));

const loginBody = z.object({
  username: z.string().min(1).max(100),
  password: z.string().min(1).max(400),
});

const forgotBody = z.object({ identifier: z.string().trim().min(1).max(320) }).strict();

const changeBody = z
  .object({
    currentPassword: z.string().max(400).optional(),
    newPassword: z.string().max(400),
  })
  .strict();

/**
 * The same words whatever happened.
 *
 * Whether the name was an administrator, whether it exists, whether it has an
 * email address and whether email is even set up are all things a stranger at
 * the sign-in page would like to learn, one guess at a time.
 */
const FORGOT_REPLY =
  "If that is an administrator account with an email address, a temporary password " +
  "is on its way to it. It works once, for 30 minutes. If nothing arrives, email may " +
  "not be set up on this server: ask another administrator, or whoever runs the " +
  "server, to reset it.";

interface Logger {
  error: (obj: object, msg: string) => void;
}

/**
 * One reset at a time per account.
 *
 * The hourly limit is a count followed by an insert, with a password hash in
 * between. Five requests fired together all counted zero before any of them
 * had inserted, and all five were sent. Queuing them per account makes each
 * one count the ones before it.
 */
const resetQueue = new Map<string, Promise<void>>();

function oneAtATime(key: string, work: () => Promise<void>): Promise<void> {
  const previous = resetQueue.get(key) ?? Promise.resolve();
  const next = previous.then(work, work);
  resetQueue.set(key, next);
  void next.finally(() => {
    if (resetQueue.get(key) === next) resetQueue.delete(key);
  });
  return next;
}

/**
 * Finds the administrator and emails them a temporary password.
 *
 * Run after the reply has gone, never before. Hashing a password and talking
 * to a mail server take a noticeable time, and a reply that came back slower
 * for real administrators than for made-up names would answer the question
 * FORGOT_REPLY is careful not to.
 */
async function sendTemporaryPassword(identifier: string, ip: string, log: Logger): Promise<void> {
  try {
    const { rows } = await query<UserRow>(
      `select id, username, name, email, role, password_hash, disabled, failed_logins, locked_until
         from users
        where (lower(username) = lower($1) or lower(email) = lower($1))
          and role = 'admin' and disabled = 0 and auth_source = 'local'`,
      [identifier],
    );
    if (rows.length === 0) {
      await auditAnonymous(ip, "Password reset requested", `${identifier}: no such administrator`);
      return;
    }

    // Nothing is issued unless it can be delivered. Issuing one cancels the
    // temporary password before it, which with email down is the one just
    // printed at the server console: the only way back in.
    const smtp = await loadSmtp();
    const reachable = whyNotSendable(smtp) === null ? await verifySmtp(smtp) : null;
    if (!reachable?.sent) {
      const why = whyNotSendable(smtp) ?? reachable?.reason ?? "the mail server did not answer";
      for (const row of rows) {
        await auditAnonymous(ip, "Password reset email failed", `${row.username}: ${why}`);
      }
      return;
    }

    for (const row of rows) {
      if (!row.email.trim()) {
        await auditAnonymous(ip, "Password reset refused", `${row.username}: no email address`);
        continue;
      }
      await oneAtATime(row.id, async () => {
        if ((await issuedInLastHour(row.id)) >= MAX_PER_HOUR) {
          await auditAnonymous(ip, "Password reset refused", `${row.username}: too many requests this hour`);
          return;
        }

        // A password printed at the server console has no address on it. It
        // was asked for by somebody with the server in front of them, and a
        // stranger at the sign-in page must not be able to cancel it, even
        // when the email would go through (to a wrong address, say).
        const { rows: fromConsole } = await query(
          `select 1 from password_resets
            where user_id = $1 and requested_ip is null and used_at is null and expires_at > $2`,
          [row.id, nowIso()],
        );
        if (fromConsole.length) {
          await auditAnonymous(ip, "Password reset refused", `${row.username}: one issued at the server is still waiting`);
          return;
        }

        const temporary = await issueTemporaryPassword(row.id, ip);
        const sent = await temporaryPassword(
          { name: row.name, username: row.username, email: row.email, role: row.role },
          temporary,
          TEMPORARY_MINUTES,
          ip,
        );
        if (sent.sent) {
          await auditAnonymous(ip, "Temporary password emailed", row.username);
        } else {
          // Nobody received it, so nobody should be able to use it.
          await spendAll(row.id);
          await auditAnonymous(ip, "Password reset email failed", `${row.username}: ${sent.reason ?? "not sent"}`);
        }
      });
    }
  } catch (err) {
    log.error({ err }, "sending a temporary password failed");
  }
}

const bootstrapBody = z.object({
  username: z.string().min(3).max(100).regex(/^[a-zA-Z0-9._-]+$/),
  name: z.string().min(1).max(200),
  email: z.string().email(),
  password: z.string(),
});

interface UserRow {
  id: string;
  username: string;
  name: string;
  email: string;
  role: UserRole;
  password_hash: string | null;
  disabled: number;
  failed_logins: number;
  locked_until: string | null;
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  /** Has an admin been created yet? Drives the first-run wizard in the SPA. */
  app.get("/api/v1/auth/bootstrap", async () => {
    const { rows } = await query<{ n: number }>("select count(*) as n from users");
    return { needsBootstrap: (rows[0]?.n ?? 0) === 0 };
  });

  /** First-run only: create the initial admin. Refuses once any user exists. */
  app.post("/api/v1/auth/bootstrap", async (request, reply) => {
    // Check the door is still open before doing anything else — a closed
    // endpoint should not reveal how its payload is validated.
    const { rows } = await query<{ n: number }>("select count(*) as n from users");
    if ((rows[0]?.n ?? 0) > 0) {
      throw new HttpError(409, "Setup has already been completed.");
    }

    const body = bootstrapBody.parse(request.body);

    const strength = validatePasswordStrength(body.password);
    if (strength) throw badRequest(strength);

    const hash = await hashPassword(body.password);
    // Asked again in the same statement that writes: hashing the password
    // takes long enough for several requests to have passed the count above.
    const { rows: created } = await query<UserRow>(
      `insert into users (id, username, name, email, role, auth_source, password_hash)
       select $1, $2, $3, $4, 'admin', 'local', $5
        where not exists (select 1 from users)
       returning id, username, name, email, role`,
      [randomUUID(), body.username, body.name, body.email, hash],
    );

    const user = created[0];
    if (!user) throw new HttpError(409, "Setup has already been completed.");
    await auditAnonymous(request.ip, "Bootstrap admin created", user.username);
    await createSession(reply, user as SessionUser, {
      ip: request.ip,
      userAgent: request.headers["user-agent"],
    });

    reply.code(201);
    return { user };
  });

  const signIn = async (request: FastifyRequest, reply: FastifyReply, done: (() => void)[]) => {
    const body = loginBody.parse(request.body);

    // Before any account is looked at, so an address past its limit can
    // neither guess nor push anyone's account into a lockout.
    const address = request.ip;
    if (addressFull(address)) {
      throw new HttpError(
        429,
        `Too many failed sign-ins from this address. Try again in ${ADDRESS_WINDOW_MINUTES} minutes.`,
      );
    }

    const { rows } = await query<UserRow>(
      `select id, username, name, email, role, password_hash, disabled, failed_logins, locked_until
         from users where username = $1`,
      [body.username],
    );
    const row = rows[0];

    // Reserved with no wait between the question and the count.
    if (addressFull(address)) {
      throw new HttpError(429, `Too many failed sign-ins from this address. Try again in ${ADDRESS_WINDOW_MINUTES} minutes.`);
    }
    const account = row ? `account:${row.id}|${address}` : "";
    // No more checks at once, for an account from an address, than it has guesses left.
    const crowded = Boolean(row) && beingChecked(account) >= Math.max(1, MAX_FAILED - pairFailures(row!.id, address));
    done.push(checkingStarted(`address:${address}`, ...(row && !crowded ? [account] : [])));

    // What the trail records as the name tried. Only a real account's name:
    // people type their password into the username box often enough that
    // whatever text arrived there must not be kept where auditors can read it.
    const tried = row ? row.username : "unknown user";

    // One generic message for every failure mode — do not leak which part was wrong.
    const reject = async (reason: string): Promise<never> => {
      await auditAnonymous(address, "Login failed", `${tried}: ${reason}`);
      noteSignIn("FAILED", tried, address, reason);
      // Recorded once, at the moment it happens, rather than for every
      // refusal after it.
      if (noteAddressFailure(address) === ADDRESS_MAX_FAILED) {
        noteSignIn("BLOCKED", tried, address, `${ADDRESS_MAX_FAILED} failed sign-ins in ${ADDRESS_WINDOW_MINUTES} minutes; this address is paused`);
        await auditAnonymous(
          address,
          "Sign-in blocked for this address",
          `${ADDRESS_MAX_FAILED} failed sign-ins in ${ADDRESS_WINDOW_MINUTES} minutes`,
        );
      }
      throw new HttpError(401, "Incorrect username or password.");
    };

    // A name with no account behind it still pays for one Argon2id check.
    // Without it a wrong guess came back in a millisecond for a made-up name
    // and in tens of milliseconds for a real one, which told anybody timing
    // the replies which usernames exist.
    if (!row || !row.password_hash) {
      await verifyPassword(await standInHash(), body.password);
      return reject("no such user");
    }
    // Each refusal pays for the same password check as a wrong guess, or the
    // quick answer would say the account exists and is shut.
    if (row.disabled || crowded) {
      await verifyPassword(row.password_hash, body.password);
      return reject(row.disabled ? "account disabled" : "too many attempts at once");
    }
    const pairLocked = pairFailures(row.id, address) >= MAX_FAILED;
    const locked = pairLocked || Boolean(row.locked_until && row.locked_until > nowIso());

    // Checked even when locked out, so that takes as long; the answer counts only when it is not.
    const matches = await verifyPassword(row.password_hash, body.password);
    let ok = !locked && matches;

    // Otherwise an administrator's temporary password, which works through a
    // lockout: being locked out is the usual reason for asking for one, and at
    // sixteen random characters, spent on first use, it is not what the lockout
    // is protecting against.
    // An invitation is for anybody; a reset only for an administrator.
    let temporary = false;
    if (!ok) {
      temporary = await useTemporaryPassword(
        row.id,
        body.password,
        row.role === "admin" ? ["reset", "invite"] : ["invite"],
      );
      ok = temporary;
    }

    if (!ok && locked) return reject("account locked");
    if (!ok) {
      // Added to in the database, not to the number read earlier: several
      // failures finishing together must each count.
      const until = new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString();
      // A lock that has run out starts the count again; otherwise one guess a
      // quarter of an hour would keep the account shut for ever.
      const { rows: counted } = await query<{ failed_logins: number }>(
        `update users set
            failed_logins = case when locked_until <= $4 then 1 else failed_logins + 1 end,
            locked_until = case when locked_until <= $4 then null
                                when failed_logins + 1 >= $2 then $3 else null end
          where id = $1 returning failed_logins`,
        [row.id, ACCOUNT_MAX_FAILED, until, nowIso()],
      );
      const failed = counted[0]?.failed_logins ?? 0;
      if (notePairFailure(row.id, address) === MAX_FAILED) {
        noteSignIn("LOCKED", row.username, address, `${MAX_FAILED} wrong passwords; this address is locked out of the account for ${LOCK_MINUTES} minutes`);
      }
      if (failed >= ACCOUNT_MAX_FAILED) noteSignIn("LOCKED", row.username, address, `${failed} wrong passwords; locked for ${LOCK_MINUTES} minutes`);
      return reject("bad password");
    }

    // Transparently upgrade the hash if our parameters have since been raised.
    if (!temporary && needsRehash(row.password_hash)) {
      const fresh = await hashPassword(body.password);
      await query("update users set password_hash = $2 where id = $1", [row.id, fresh]);
    }

    await query(
      "update users set failed_logins = 0, locked_until = null, last_login_at = $2 where id = $1",
      [row.id, nowIso()],
    );

    clearPairs(row.id, address);

    const user: SessionUser = {
      id: row.id,
      username: row.username,
      name: row.name,
      email: row.email,
      role: row.role,
      ...(temporary ? { mustChangePassword: true } : {}),
    };
    await createSession(reply, user, {
      ip: request.ip,
      userAgent: request.headers["user-agent"],
      mustChangePassword: temporary,
    });
    request.user = user;
    await audit(request, {
      action: temporary ? "Signed in with a temporary password" : "Signed in",
      entity: "user",
      entityId: row.id,
    });

    return { user };
  };

  app.post("/api/v1/auth/login", async (request, reply) => {
    const done: (() => void)[] = [];
    try {
      return await signIn(request, reply, done);
    } finally {
      for (const finished of done) finished();
    }
  });

  /**
   * "Forgot password?" on the sign-in page. Administrators only.
   *
   * Answers immediately and identically every time; the work happens after.
   * Limited per address as well as per account, so the form cannot be used to
   * fill an administrator's inbox.
   */
  app.post(
    "/api/v1/auth/forgot",
    { config: { rateLimit: { max: 5, timeWindow: "15 minutes" } } },
    async (request) => {
      const { identifier } = forgotBody.parse(request.body);
      void sendTemporaryPassword(identifier, request.ip, request.log);
      return { ok: true, message: FORGOT_REPLY };
    },
  );

  /**
   * Choosing a new password: after signing in with a temporary one, or at any
   * time from Profile.
   *
   * The current password is required except straight after a temporary one,
   * where the whole point is that it has been forgotten. Every other session
   * for the account ends, and any temporary password still outstanding is
   * spent.
   */
  app.post("/api/v1/auth/password", { preHandler: canRead }, async (request) => {
    requireAuth(request);
    const body = changeBody.parse(request.body);

    const { rows } = await query<{ password_hash: string | null; auth_source: string }>(
      "select password_hash, auth_source from users where id = $1",
      [request.user.id],
    );
    const row = rows[0];
    if (!row || row.auth_source !== "local" || !row.password_hash) {
      throw badRequest("This account signs in through your identity provider.");
    }

    if (!request.user.mustChangePassword) {
      if (!body.currentPassword || !(await verifyPassword(row.password_hash, body.currentPassword))) {
        throw badRequest("Your current password is not right.");
      }
    }

    const complaint = validatePasswordStrength(body.newPassword);
    if (complaint) throw badRequest(complaint);
    if (await verifyPassword(row.password_hash, body.newPassword)) {
      throw badRequest("Choose a password different from your current one.");
    }

    await query(
      `update users set password_hash = $2, failed_logins = 0, locked_until = null,
                        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        where id = $1`,
      [request.user.id, await hashPassword(body.newPassword)],
    );
    await spendAll(request.user.id);
    clearPairs(request.user.id);
    await afterPasswordChange(request.user.id, request.sessionId);

    await audit(request, {
      action: request.user.mustChangePassword ? "Password chosen after a temporary password" : "Password changed",
      entity: "user",
      entityId: request.user.id,
    });

    const { mustChangePassword: _done, ...user } = request.user;
    void ownPasswordChanged({ name: user.name, username: user.username, email: user.email, role: user.role })
      .catch(() => undefined);

    return { user };
  });

  app.post("/api/v1/auth/logout", async (request, reply) => {
    if (request.user) {
      await audit(request, { action: "Signed out", entity: "user", entityId: request.user.id });
    }
    await destroySession(request, reply);
    return { ok: true };
  });

  app.get("/api/v1/auth/me", async (request) => {
    requireAuth(request);
    return { user: request.user };
  });

  /** Admin-only listing, so the SPA can render the user-management screen. */
}
