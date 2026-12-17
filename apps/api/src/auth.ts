import { describeError } from '@hookflow/config/describe-error';
import {
  accounts,
  invitations,
  members,
  organizations,
  sessions,
  users,
  verifications,
  type Db,
} from '@hookflow/db';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { organization } from 'better-auth/plugins';
import { auditOrganizationChanges } from './auth-audit.ts';
import type { SendEmail } from './email.ts';

export interface AuthOptions {
  db: Db;
  secret: string;
  webUrl: string;
  sendEmail: SendEmail;
}

export function createAuth({ db, secret, webUrl, sendEmail }: AuthOptions) {
  return betterAuth({
    appName: 'HookFlow',
    // Browsers reach the API through the web app, so cookies and links use its address.
    baseURL: webUrl,
    basePath: '/api/auth',
    secret,
    telemetry: { enabled: false },
    // routes/auth.ts does this. The built-in limiter puts everyone without a known IP address in
    // one bucket, which would include all requests made by the web app's server.
    rateLimit: { enabled: false },
    // Its own error logging would print query values, such as emails and session tokens.
    logger: {
      level: 'warn',
      log: (level, message, ...details: unknown[]) => {
        const [error] = details.filter((detail) => detail instanceof Error);
        console.error(
          JSON.stringify({ level, msg: message, ...(error && { err: describeError(error) }) }),
        );
      },
    },
    // Unexpected errors go to the API's error handler. Expected ones, such as a wrong password,
    // still get their normal answer.
    onAPIError: { throw: true },
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
        organization: organizations,
        member: members,
        invitation: invitations,
      },
      transaction: true,
    }),
    advanced: {
      database: { generateId: false },
      // Better Auth skips this check under test unless told otherwise.
      disableOriginCheck: false,
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }) =>
        sendEmail({
          to: user.email,
          subject: 'Reset your HookFlow password',
          text: `Choose a new password:\n${url}\n\nThe link works for one hour. If you didn't ask for this, ignore this email.`,
        }),
    },
    emailVerification: {
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: ({ user, url }) =>
        sendEmail({
          to: user.email,
          subject: 'Confirm your HookFlow email address',
          text: `Confirm your email address to finish signing up:\n${url}`,
        }),
    },
    hooks: { after: auditOrganizationChanges(db) },
    plugins: [
      organization({
        requireEmailVerificationOnInvitation: true,
        cancelPendingInvitationsOnReInvite: true,
        sendInvitationEmail: ({ id, email, inviter, organization }) =>
          sendEmail({
            to: email,
            subject: `Join ${organization.name} on HookFlow`,
            text: `${inviter.user.name} invited you to join ${organization.name} on HookFlow:\n${webUrl}/invitations/${id}\n\nThe invitation works for 48 hours.`,
          }),
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
