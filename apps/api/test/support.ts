import { randomUUID } from 'node:crypto';
import { createSecretBox } from '@hookflow/config/secret-box';
import { createTestDatabase } from '@hookflow/db/testing';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { afterAll, beforeAll } from 'vitest';
import { buildApp } from '../src/app.ts';
import { createAuth } from '../src/auth.ts';
import type { RateLimiter } from '../src/rate-limit.ts';
import type { Email } from '../src/email.ts';

export const secretBox = createSecretBox(Buffer.alloc(32, 7));
export const webUrl = 'http://localhost:3000';
export const password = 'correct horse battery';
export const inbox: Email[] = [];
export const log: string[] = [];

export const ingestUrl = 'https://in.hookflow.test';

export let database: Awaited<ReturnType<typeof createTestDatabase>>;
export let app: FastifyInstance;

/** Starts the API on a temporary database for the current test file. */
export function useApi(options: { limiter?: RateLimiter; behindProxy?: boolean } = {}) {
  beforeAll(async () => {
    database = await createTestDatabase();
    const db = database.appDb;
    const auth = createAuth({
      db,
      webUrl,
      secret: 'test-secret-that-is-long-enough-to-use',
      sendEmail: (email) => {
        inbox.push(email);
        return Promise.resolve();
      },
    });
    app = buildApp({
      db,
      auth,
      webUrl,
      ingestUrl,
      secretBox,
      limiter: { check: () => Promise.resolve() },
      retentionDays: 30,
      checks: {},
      logLevel: 'info',
      logStream: { write: (line) => void log.push(line) },
      ...options,
    });
  });

  afterAll(async () => {
    await app?.close();
    await database?.drop();
  });
}

/** Acts like one browser: sends its cookies and the web app's origin. */
export class Browser {
  cookies = new Map<string, string>();
  email = `${randomUUID()}@example.com`;

  cookieHeader() {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  async send(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) {
    const options: InjectOptions = {
      method,
      url,
      headers: {
        origin: webUrl,
        cookie: this.cookieHeader(),
      },
      ...(payload && { payload }),
    };
    const response = await app.inject(options);
    for (const { name, value } of response.cookies) this.cookies.set(name, value);
    return response;
  }

  async post<T>(url: string, payload: object): Promise<T> {
    const response = await this.send('POST', url, payload);
    if (response.statusCode >= 300) throw new Error(`${response.statusCode} ${response.body}`);
    return response.json<T>();
  }

  async signUp() {
    const { email } = this;
    await this.post('/api/auth/sign-up/email', { name: 'Ada', email, password });
    await this.send('GET', linkIn(lastEmailTo(email)));
    return this;
  }

  async createOrganization() {
    const slug = `acme-${randomUUID()}`;
    const { id } = await this.post<{ id: string }>('/api/auth/organization/create', {
      name: 'Acme',
      slug,
    });
    return `/api/v1/organizations/${id}`;
  }

  /** Invites another browser's user and accepts as them. */
  async addMember(organizationUrl: string, invitee: Browser, role: string) {
    await this.post('/api/auth/organization/invite-member', {
      organizationId: organizationUrl.split('/').at(-1),
      email: invitee.email,
      role,
    });
    const invitationId = linkIn(lastEmailTo(invitee.email)).split('/').at(-1);
    await invitee.post('/api/auth/organization/accept-invitation', { invitationId });
  }
}

export function lastEmailTo(address: string): Email {
  const email = inbox.findLast(({ to }) => to === address);
  if (!email) throw new Error(`No email for ${address}`);
  return email;
}

export function linkIn({ text }: Email): string {
  const link = /http\S+/.exec(text)?.[0];
  if (!link) throw new Error('No link in email');
  return link.replace(webUrl, '');
}

export interface Created {
  id: string;
}

/** An organization with one project, and the browser of its owner. */
export async function createProject() {
  const owner = await new Browser().signUp();
  const organizationUrl = await owner.createOrganization();
  const project = await owner.post<Created>(`${organizationUrl}/projects`, { name: 'Shop' });
  return { owner, organizationUrl, project };
}
