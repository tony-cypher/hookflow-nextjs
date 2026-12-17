import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createApiLogin } from '../src/api-login.ts';
import {
  createAppDb,
  createOwnerDb,
  organizations,
  projects,
  sql,
  withTenant,
} from '../src/index.ts';
import { createTestDatabase } from '../src/testing.ts';

let database: Awaited<ReturnType<typeof createTestDatabase>>;

beforeAll(async () => {
  database = await createTestDatabase();
});

afterAll(async () => {
  // Roles belong to the whole server, so dropping the database doesn't remove this one.
  await database?.ownerDb.execute(sql`drop role if exists hookflow_api`);
  await database?.drop();
});

function urlFor(password: string) {
  const { connectionString } = database.ownerDb.$client.options;
  const url = new URL(connectionString ?? '');
  url.username = 'hookflow_api';
  url.password = password;
  return url.href;
}

test('the API login can only act as the restricted role', async () => {
  const { ownerDb } = database;
  const password = `it's-${randomUUID()}`;
  await createApiLogin(ownerDb, 'the-first-password');
  await createApiLogin(ownerDb, password); // Running it again changes the password.

  const old = createAppDb(urlFor('the-first-password'));
  await expect(old.execute(sql`select 1`)).rejects.toMatchObject({ cause: { code: '28P01' } });
  await old.$client.end();

  const [org] = await ownerDb
    .insert(organizations)
    .values({ name: 'Acme', slug: randomUUID() })
    .returning();
  const organizationId = org?.id ?? '';
  const api = createAppDb(urlFor(password));
  try {
    await withTenant(api, organizationId, (tx) =>
      tx.insert(projects).values({ organizationId, name: 'Shop', slug: 'shop' }),
    );
    expect(await api.$count(projects)).toBe(0); // Hidden outside withTenant().

    const denied = { cause: { code: '42501' } };
    await expect(api.execute(sql`set role hookflow`)).rejects.toMatchObject(denied);
    await expect(
      api.transaction(async (tx) => {
        await tx.execute(sql`set local role none`);
        await tx.select().from(projects);
      }),
    ).rejects.toMatchObject(denied);
    await expect(
      api.execute(sql`alter table projects disable row level security`),
    ).rejects.toMatchObject(denied);
  } finally {
    await api.$client.end();
  }

  // Without the option that picks the role, it can do nothing at all.
  const bare = createOwnerDb(urlFor(password));
  await expect(bare.select().from(projects)).rejects.toMatchObject({ cause: { code: '42501' } });
  await bare.$client.end();
});
