import { randomUUID } from 'node:crypto';
import { apiKeys } from '@hookflow/db';
import { createTestDatabase } from '@hookflow/db/testing';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildApp } from '../src/app.ts';
import { createAuth } from '../src/auth.ts';
import type { Email } from '../src/email.ts';

const webUrl = 'http://localhost:3000';
const password = 'correct horse battery';
const inbox: Email[] = [];
const log: string[] = [];

let database: Awaited<ReturnType<typeof createTestDatabase>>;
let app: FastifyInstance;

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
    checks: {},
    logLevel: 'info',
    logStream: { write: (line) => void log.push(line) },
  });
});

afterAll(async () => {
  await app?.close();
  await database?.drop();
});

/** Acts like one browser: sends its cookies and the web app's origin. */
class Browser {
  cookies = new Map<string, string>();
  email = `${randomUUID()}@example.com`;

  cookieHeader() {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  async send(method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) {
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

function lastEmailTo(address: string): Email {
  const email = inbox.findLast(({ to }) => to === address);
  if (!email) throw new Error(`No email for ${address}`);
  return email;
}

function linkIn({ text }: Email): string {
  const link = /http\S+/.exec(text)?.[0];
  if (!link) throw new Error('No link in email');
  return link.replace(webUrl, '');
}

interface Created {
  id: string;
}

async function createProjectWithKey(access: 'read' | 'write' = 'read') {
  const owner = await new Browser().signUp();
  const organizationUrl = await owner.createOrganization();
  const project = await owner.post<Created>(`${organizationUrl}/projects`, { name: 'Shop' });
  const keysUrl = `${organizationUrl}/projects/${project.id}/api-keys`;
  const key = await owner.post<Created & { key: string }>(keysUrl, { name: 'CI', access });
  return { owner, organizationUrl, project, keysUrl, key };
}

const withKey = (key: string) =>
  app.inject({ url: '/api/v1/project', headers: { authorization: `Bearer ${key}` } });

test('signing in requires a confirmed email address', async () => {
  const user = new Browser();
  const { email } = user;
  await user.post('/api/auth/sign-up/email', { name: 'Ada', email, password });
  const signIn = () => user.send('POST', '/api/auth/sign-in/email', { email, password });
  expect((await signIn()).statusCode).toBe(403);
  await user.send('GET', linkIn(lastEmailTo(email)));
  expect((await signIn()).statusCode).toBe(200);
});

test('a password reset signs out existing sessions', async () => {
  const user = await new Browser().signUp();
  const organizationUrl = await user.createOrganization();
  const { email } = user;
  await user.post('/api/auth/request-password-reset', { email, redirectTo: '/reset-password' });
  const { headers } = await user.send('GET', linkIn(lastEmailTo(email)));
  const token = new URL(String(headers.location), webUrl).searchParams.get('token');
  const newPassword = 'a different password';
  await new Browser().post('/api/auth/reset-password', { token, newPassword });

  expect((await user.send('GET', `${organizationUrl}/projects`)).statusCode).toBe(401);
  await user.post('/api/auth/sign-in/email', { email, password: newPassword });
  expect((await user.send('GET', `${organizationUrl}/projects`)).statusCode).toBe(200);
});

test('secrets in URLs and headers stay out of the logs', async () => {
  const user = await new Browser().signUp();
  const { email } = user;
  const confirmation = linkIn(lastEmailTo(email));
  await user.post('/api/auth/request-password-reset', { email, redirectTo: '/reset-password' });
  const reset = linkIn(lastEmailTo(email));
  await user.send('GET', reset);
  const { key } = await createProjectWithKey();
  await withKey(key.key);

  const written = log.join('');
  expect(written).toContain('/api/auth/*');
  const token = new URL(confirmation, webUrl).searchParams.get('token');
  const resetToken = new URL(reset, webUrl).pathname.split('/').at(-1);
  for (const secret of [token, resetToken, key.key, password]) {
    expect(secret).toBeTruthy();
    expect(written).not.toContain(secret);
  }
});

test('other websites cannot use a signed-in session', async () => {
  const { owner, organizationUrl } = await createProjectWithKey();
  const forge = (url: string, payload: object) =>
    app.inject({
      method: 'POST',
      url,
      headers: { origin: 'https://evil.example', cookie: owner.cookieHeader() },
      payload,
    });
  const organization = { name: 'Evil', slug: 'evil' };
  expect((await forge('/api/auth/organization/create', organization)).statusCode).toBe(403);
  expect((await forge(`${organizationUrl}/projects`, { name: 'Evil' })).statusCode).toBe(403);
});

test('strangers cannot tell whether an organization exists', async () => {
  const { organizationUrl, keysUrl } = await createProjectWithKey();
  const stranger = await new Browser().signUp();
  const real = await stranger.send('GET', `${organizationUrl}/projects`);
  const missing = await stranger.send('GET', `/api/v1/organizations/${randomUUID()}/projects`);
  expect(real.statusCode).toBe(404);
  expect(real.body).toBe(missing.body);
  expect((await stranger.send('GET', keysUrl)).statusCode).toBe(404);
  expect((await app.inject(`${organizationUrl}/projects`)).statusCode).toBe(401);
});

test("an owner cannot reach another organization's project through their own", async () => {
  const victim = await createProjectWithKey();
  const attacker = await new Browser().signUp();
  const ownUrl = await attacker.createOrganization();
  const keysUrl = `${ownUrl}/projects/${victim.project.id}/api-keys`;
  expect((await attacker.send('GET', keysUrl)).json()).toEqual([]);
  const create = await attacker.send('POST', keysUrl, { name: 'Stolen', access: 'write' });
  expect(create.statusCode).toBe(404);
  const revoke = await attacker.send('DELETE', `${keysUrl}/${victim.key.id}`);
  expect(revoke.statusCode).toBe(404);
  expect((await withKey(victim.key.key)).statusCode).toBe(200);
});

test('members can look but only admins and owners can change things', async () => {
  const { owner, organizationUrl, keysUrl } = await createProjectWithKey();
  const [member, admin] = [await new Browser().signUp(), await new Browser().signUp()];
  await owner.addMember(organizationUrl, member, 'member');
  await owner.addMember(organizationUrl, admin, 'admin');

  expect((await member.send('GET', `${organizationUrl}/projects`)).json()).toHaveLength(1);
  const project = { name: 'New' };
  const key = { name: 'New', access: 'read' };
  expect((await member.send('POST', `${organizationUrl}/projects`, project)).statusCode).toBe(403);
  expect((await member.send('POST', keysUrl, key)).statusCode).toBe(403);
  expect((await admin.send('POST', `${organizationUrl}/projects`, project)).statusCode).toBe(201);
  expect((await admin.send('POST', keysUrl, key)).statusCode).toBe(201);
});

test('an invitation only works for the invited person', async () => {
  const owner = await new Browser().signUp();
  const organizationUrl = await owner.createOrganization();
  const [invitee, thief] = [await new Browser().signUp(), await new Browser().signUp()];
  await owner.post('/api/auth/organization/invite-member', {
    organizationId: organizationUrl.split('/').at(-1),
    email: invitee.email,
    role: 'admin',
  });
  const invitationId = linkIn(lastEmailTo(invitee.email)).split('/').at(-1);
  const accept = await thief.send('POST', '/api/auth/organization/accept-invitation', {
    invitationId,
  });
  expect(accept.statusCode).toBe(403);
  expect((await thief.send('GET', `${organizationUrl}/projects`)).statusCode).toBe(404);
});

test('an API key identifies its project until it is revoked', async () => {
  const { owner, project, keysUrl, key } = await createProjectWithKey();
  expect((await withKey(key.key)).json()).toMatchObject({ id: project.id, name: 'Shop' });
  expect((await withKey(`hf_${'A'.repeat(43)}`)).statusCode).toBe(401);

  const [listed] = (await owner.send('GET', keysUrl)).json<{ lastUsedAt: string | null }[]>();
  expect(listed?.lastUsedAt).not.toBeNull();

  expect((await owner.send('DELETE', `${keysUrl}/${key.id}`)).statusCode).toBe(204);
  expect((await withKey(key.key)).statusCode).toBe(401);
});

test('the full API key is shown once and never stored', async () => {
  const { owner, keysUrl, key } = await createProjectWithKey();
  expect((await owner.send('GET', keysUrl)).body).not.toContain(key.key);
  const stored = JSON.stringify(await database.ownerDb.select().from(apiKeys));
  expect(stored).not.toContain(key.key);
});

test('rejects bad input with a useful message', async () => {
  const { owner, organizationUrl } = await createProjectWithKey();
  const create = (name: string) => owner.send('POST', `${organizationUrl}/projects`, { name });
  expect((await create('  ')).statusCode).toBe(400);
  expect((await create('!!!')).json()).toMatchObject({ fields: [{ field: 'name' }] });
  expect((await create('Shop')).statusCode).toBe(409);
  expect((await create('Café #2')).json()).toMatchObject({ slug: 'cafe-2' });
});
