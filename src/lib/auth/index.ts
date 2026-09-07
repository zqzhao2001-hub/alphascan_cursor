import { cookies } from "next/headers";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "../db";
import { emailTokens, sessions, users, type UserRow } from "../db/schema";
import { hashPassword, normalizeEmail, randomId, randomToken, sha256, verifyPassword } from "./crypto";
import { sendResetCodeEmail, sendVerifyEmail } from "./mail";

export const SESSION_COOKIE = "alphascan_session";
const SESSION_DAYS = 30;
const VERIFY_HOURS = 24;

export type PublicUser = {
  id: string;
  email: string;
  emailVerified: boolean;
};

function toPublic(user: UserRow): PublicUser {
  return {
    id: user.id,
    email: user.email,
    emailVerified: !!user.emailVerifiedAt,
  };
}

export async function registerUser(emailRaw: string, password: string): Promise<
  | { ok: true; user: PublicUser }
  | { ok: false; error: string; code?: string }
> {
  const email = normalizeEmail(emailRaw);
  const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existing[0]) {
    return { ok: false, error: "该邮箱已注册", code: "email_taken" };
  }

  const now = Date.now();
  const userId = randomId(12);
  const passwordHash = await hashPassword(password);

  await db.insert(users).values({
    id: userId,
    email,
    passwordHash,
    emailVerifiedAt: null,
    createdAt: now,
  });

  const rawToken = randomToken(32);
  await db.insert(emailTokens).values({
    id: randomId(12),
    userId,
    tokenHash: sha256(rawToken),
    purpose: "verify_email",
    expiresAt: now + VERIFY_HOURS * 60 * 60 * 1000,
    usedAt: null,
    createdAt: now,
  });

  const mailed = await sendVerifyEmail(email, rawToken);
  if (!mailed.ok) {
    return {
      ok: true,
      user: { id: userId, email, emailVerified: false },
    };
  }

  return {
    ok: true,
    user: { id: userId, email, emailVerified: false },
  };
}

export async function resendVerification(emailRaw: string): Promise<{ ok: boolean; error?: string }> {
  const email = normalizeEmail(emailRaw);
  const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const user = rows[0];
  if (!user) return { ok: false, error: "账号不存在" };
  if (user.emailVerifiedAt) return { ok: false, error: "邮箱已验证，请直接登录" };

  const now = Date.now();
  const rawToken = randomToken(32);
  await db.insert(emailTokens).values({
    id: randomId(12),
    userId: user.id,
    tokenHash: sha256(rawToken),
    purpose: "verify_email",
    expiresAt: now + VERIFY_HOURS * 60 * 60 * 1000,
    usedAt: null,
    createdAt: now,
  });

  const mailed = await sendVerifyEmail(email, rawToken);
  if (!mailed.ok) return { ok: false, error: mailed.error || "邮件发送失败" };
  return { ok: true };
}

export async function verifyEmailToken(rawToken: string): Promise<{ ok: boolean; error?: string }> {
  const tokenHash = sha256(rawToken);
  const now = Date.now();
  const rows = await db
    .select()
    .from(emailTokens)
    .where(
      and(
        eq(emailTokens.tokenHash, tokenHash),
        eq(emailTokens.purpose, "verify_email"),
        isNull(emailTokens.usedAt),
        gt(emailTokens.expiresAt, now)
      )
    )
    .limit(1);

  const token = rows[0];
  if (!token) return { ok: false, error: "验证链接无效或已过期" };

  await db
    .update(emailTokens)
    .set({ usedAt: now })
    .where(eq(emailTokens.id, token.id));

  await db
    .update(users)
    .set({ emailVerifiedAt: now })
    .where(eq(users.id, token.userId));

  return { ok: true };
}

export async function loginUser(
  emailRaw: string,
  password: string
): Promise<
  | { ok: true; user: PublicUser; sessionToken: string; expiresAt: number }
  | { ok: false; error: string; code?: string }
> {
  const email = normalizeEmail(emailRaw);
  const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const user = rows[0];
  if (!user) return { ok: false, error: "邮箱或密码错误", code: "invalid" };

  const match = await verifyPassword(password, user.passwordHash);
  if (!match) return { ok: false, error: "邮箱或密码错误", code: "invalid" };

  if (!user.emailVerifiedAt) {
    return { ok: false, error: "请先验证邮箱", code: "unverified" };
  }

  const now = Date.now();
  const sessionToken = randomToken(32);
  const expiresAt = now + SESSION_DAYS * 24 * 60 * 60 * 1000;

  await db.insert(sessions).values({
    id: randomId(12),
    userId: user.id,
    tokenHash: sha256(sessionToken),
    expiresAt,
    createdAt: now,
  });

  return { ok: true, user: toPublic(user), sessionToken, expiresAt };
}

export async function logoutSession(rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  await db.delete(sessions).where(eq(sessions.tokenHash, sha256(rawToken)));
}

export async function getUserBySession(rawToken: string | undefined): Promise<PublicUser | null> {
  if (!rawToken) return null;
  const now = Date.now();
  const rows = await db
    .select({
      user: users,
      session: sessions,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, sha256(rawToken)), gt(sessions.expiresAt, now)))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  return toPublic(row.user);
}

export async function getCurrentUser(): Promise<PublicUser | null> {
  const jar = await cookies();
  return getUserBySession(jar.get(SESSION_COOKIE)?.value);
}

export function sessionCookieOptions(expiresAt: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    expires: new Date(expiresAt),
  };
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const user = rows[0];
  if (!user) return { ok: false, error: "用户不存在" };

  const match = await verifyPassword(currentPassword, user.passwordHash);
  if (!match) return { ok: false, error: "当前密码不正确" };

  const passwordHash = await hashPassword(newPassword);
  await db.update(users).set({ passwordHash }).where(eq(users.id, userId));
  return { ok: true };
}

function generateOtp(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

const RESET_MINUTES = 10;

/** Always returns ok to avoid email enumeration. */
export async function requestPasswordReset(emailRaw: string): Promise<{ ok: true }> {
  const email = normalizeEmail(emailRaw);
  const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const user = rows[0];
  if (!user) return { ok: true };

  const now = Date.now();
  const code = generateOtp();
  await db.insert(emailTokens).values({
    id: randomId(12),
    userId: user.id,
    tokenHash: sha256(`reset:${email}:${code}`),
    purpose: "reset_password",
    expiresAt: now + RESET_MINUTES * 60 * 1000,
    usedAt: null,
    createdAt: now,
  });

  await sendResetCodeEmail(email, code);
  return { ok: true };
}

export async function confirmPasswordReset(
  emailRaw: string,
  code: string,
  newPassword: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const email = normalizeEmail(emailRaw);
  const trimmed = code.trim();
  if (!/^\d{6}$/.test(trimmed)) return { ok: false, error: "验证码格式不正确" };

  const rows = await db.select().from(users).where(eq(users.email, email)).limit(1);
  const user = rows[0];
  if (!user) return { ok: false, error: "验证码无效或已过期" };

  const now = Date.now();
  const tokenHash = sha256(`reset:${email}:${trimmed}`);
  const tokens = await db
    .select()
    .from(emailTokens)
    .where(
      and(
        eq(emailTokens.userId, user.id),
        eq(emailTokens.tokenHash, tokenHash),
        eq(emailTokens.purpose, "reset_password"),
        isNull(emailTokens.usedAt),
        gt(emailTokens.expiresAt, now)
      )
    )
    .limit(1);

  const token = tokens[0];
  if (!token) return { ok: false, error: "验证码无效或已过期" };

  await db.update(emailTokens).set({ usedAt: now }).where(eq(emailTokens.id, token.id));
  const passwordHash = await hashPassword(newPassword);
  await db.update(users).set({ passwordHash }).where(eq(users.id, user.id));
  return { ok: true };
}
