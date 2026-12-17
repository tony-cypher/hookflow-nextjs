import { auditLogs, sql, withTenant } from '@hookflow/db';
import { expect, test } from 'vitest';
import { Browser, createProject, database, log, useApi, type Created } from './support.ts';

useApi();

interface AuditPage {
  entries: { id: string; actorEmail: string; action: string; target: string }[];
  nextBefore: string | null;
}

const read = async (browser: Browser, organizationUrl: string, query = '') =>
  (await browser.send('GET', `${organizationUrl}/audit-log${query}`)).json<AuditPage>();

test('records who changed what, including failed attempts not at all', async () => {
  const { owner, organizationUrl, project } = await createProject();
  const projectUrl = `${organizationUrl}/projects/${project.id}`;
  await owner.send('POST', `${organizationUrl}/projects`, { name: 'Shop' }); // Already exists.
  const key = await owner.post<Created>(`${projectUrl}/api-keys`, { name: 'CI', access: 'read' });
  await owner.send('DELETE', `${projectUrl}/api-keys/${key.id}`);
  const source = await owner.post<Created>(`${projectUrl}/sources`, {
    provider: 'stripe',
    name: 'Stripe',
  });
  const sourceUrl = `${organizationUrl}/sources/${source.id}`;
  await owner.send('PATCH', sourceUrl, { signingSecret: 'whsec_do_not_record', enabled: false });
  const target = { name: 'App', url: 'https://app.example.com' };
  const destination = await owner.post<Created>(`${sourceUrl}/destinations`, target);
  const destinationUrl = `${organizationUrl}/destinations/${destination.id}`;
  await owner.send('GET', `${destinationUrl}/signing-secret`);
  await owner.send('POST', `${destinationUrl}/replace-secret`);

  const { entries } = await read(owner, organizationUrl);
  expect(entries.map(({ action, target }) => [action, target]).reverse()).toEqual([
    ['organization.created', 'Acme'],
    ['project.created', 'Shop'],
    ['api_key.created', expect.stringMatching(/^CI \(hf_/)],
    ['api_key.revoked', expect.stringMatching(/^CI \(hf_/)],
    ['source.created', 'Stripe'],
    ['source.paused', 'Stripe'],
    ['source.secret_changed', 'Stripe'],
    ['destination.created', 'App'],
    ['destination.secret_viewed', 'App'],
    ['destination.secret_replaced', 'App'],
  ]);
  expect(new Set(entries.map((entry) => entry.actorEmail))).toEqual(new Set([owner.email]));
  expect(JSON.stringify(entries) + log.join('')).not.toContain('whsec_');
});

test('records changes to the members', async () => {
  const { owner, organizationUrl } = await createProject();
  const organizationId = organizationUrl.split('/').at(-1);
  const member = await new Browser().signUp();
  await owner.addMember(organizationUrl, member, 'member');
  const list = await owner.send(
    'GET',
    `/api/auth/organization/list-members?organizationId=${organizationId}`,
  );
  const { members } = list.json<{ members: { id: string; role: string }[] }>();
  const memberId = members.find(({ role }) => role === 'member')?.id;
  await owner.post('/api/auth/organization/update-member-role', {
    organizationId,
    memberId,
    role: 'admin',
  });
  await owner.post('/api/auth/organization/remove-member', {
    organizationId,
    memberIdOrEmail: member.email,
  });
  const invited = await owner.post<Created>('/api/auth/organization/invite-member', {
    organizationId,
    email: 'new@example.com',
    role: 'admin',
  });
  await owner.post('/api/auth/organization/cancel-invitation', { invitationId: invited.id });

  const { entries } = await read(owner, organizationUrl);
  expect(
    entries
      .reverse()
      .slice(2)
      .map(({ actorEmail, action, target }) => [actorEmail, action, target]),
  ).toEqual([
    [owner.email, 'member.invited', `${member.email} (member)`],
    [member.email, 'member.joined', `${member.email} (member)`],
    [owner.email, 'member.role_changed', `${member.email} (admin)`],
    [owner.email, 'member.removed', member.email],
    [owner.email, 'member.invited', 'new@example.com (admin)'],
    [owner.email, 'invitation.canceled', 'new@example.com (admin)'],
  ]);
});

test('only admins and owners of the organization can read it', async () => {
  const { owner, organizationUrl } = await createProject();
  const member = await new Browser().signUp();
  await owner.addMember(organizationUrl, member, 'member');
  expect((await member.send('GET', `${organizationUrl}/audit-log`)).statusCode).toBe(403);
  const stranger = await new Browser().signUp();
  expect((await stranger.send('GET', `${organizationUrl}/audit-log`)).statusCode).toBe(404);
});

test('the API cannot rewrite history', async () => {
  const { owner, organizationUrl } = await createProject();
  const organizationId = organizationUrl.split('/').at(-1) ?? '';
  const denied = { cause: { code: '42501' } };
  const attempt = (statement: ReturnType<typeof sql>) =>
    withTenant(database.appDb, organizationId, (tx) => tx.execute(statement));
  await expect(attempt(sql`delete from audit_logs`)).rejects.toMatchObject(denied);
  await expect(attempt(sql`update audit_logs set target = 'x'`)).rejects.toMatchObject(denied);
  expect((await read(owner, organizationUrl)).entries).toHaveLength(2);
});

test('pages through a long log', async () => {
  const { owner, organizationUrl } = await createProject();
  const organizationId = organizationUrl.split('/').at(-1) ?? '';
  for (let i = 0; i < 60; i++) {
    await database.ownerDb
      .insert(auditLogs)
      .values({ organizationId, actorEmail: 'a@example.com', action: 'source.paused' });
  }
  const newest = await read(owner, organizationUrl);
  const older = await read(owner, organizationUrl, `?before=${newest.nextBefore}`);
  expect([newest.entries.length, older.entries.length, older.nextBefore]).toEqual([50, 12, null]);
});
