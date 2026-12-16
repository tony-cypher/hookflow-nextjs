import 'server-only';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';

const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

export type Role = 'owner' | 'admin' | 'member';

export interface Organization {
  id: string;
  name: string;
  slug: string;
}

export interface Project extends Organization {
  createdAt: string;
}

export interface ApiKey {
  id: string;
  name: string;
  access: 'read' | 'write';
  prefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export type Provider = 'paystack' | 'stripe' | 'generic';

export interface Source {
  id: string;
  projectId: string;
  name: string;
  provider: Provider;
  enabled: boolean;
  url: string;
  hasSigningSecret: boolean;
  signatureHeader: string | null;
  eventIdHeader: string | null;
}

export interface Destination {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
}

export interface Delivery {
  id: string;
  destination: string;
  status: 'pending' | 'delivering' | 'delivered' | 'retrying' | 'dead';
  attemptCount: number;
  nextAttemptAt: string | null;
  /** The result of the latest finished attempt. */
  statusCode: number | null;
  error: string | null;
}

export interface WebhookEvent {
  id: string;
  eventType: string | null;
  receivedAt: string;
  deliveries: Delivery[];
}

export interface SourceDetails extends Source {
  destinations: Destination[];
  recentEvents: WebhookEvent[];
}

export interface Member {
  id: string;
  role: Role;
  user: { id: string; name: string; email: string };
}

export interface Invitation {
  id: string;
  email: string;
  role: Role;
  status: string;
  expiresAt: string;
}

interface Session {
  user: { id: string; name: string; email: string };
}

async function get<T>(path: string): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, {
    cache: 'no-store',
    headers: { cookie: (await cookies()).toString() },
  });
  if (response.status === 401) redirect('/sign-in');
  if (response.status === 404) notFound();
  if (!response.ok) throw new Error(`GET ${path} failed with ${response.status}`);
  return (await response.json()) as T;
}

export const getSession = cache(() => get<Session | null>('/api/auth/get-session'));

export async function requireSession(): Promise<Session> {
  return (await getSession()) ?? redirect('/sign-in');
}

export const listOrganizations = cache(async () => {
  await requireSession();
  return get<Organization[]>('/api/auth/organization/list');
});

/** The organization in the URL, with the signed-in user's role in it. */
export const getOrganization = cache(async (slug: string) => {
  const { user } = await requireSession();
  const organization = (await listOrganizations()).find((item) => item.slug === slug);
  if (!organization) notFound();
  const { members } = await get<{ members: Member[] }>(
    `/api/auth/organization/list-members?organizationId=${organization.id}`,
  );
  const role = members.find((member) => member.user.id === user.id)?.role;
  return { ...organization, members, canManage: role === 'owner' || role === 'admin' };
});

export async function listInvitations(organizationId: string): Promise<Invitation[]> {
  const invitations = await get<Invitation[]>(
    `/api/auth/organization/list-invitations?organizationId=${organizationId}`,
  );
  const now = new Date();
  return invitations.filter(
    ({ status, expiresAt }) => status === 'pending' && new Date(expiresAt) > now,
  );
}

export const listProjects = cache((organizationId: string) =>
  get<Project[]>(`/api/v1/organizations/${organizationId}/projects`),
);

/** The project in the URL. */
export async function getProject(organizationId: string, slug: string): Promise<Project> {
  const project = (await listProjects(organizationId)).find((item) => item.slug === slug);
  return project ?? notFound();
}

export const listApiKeys = (organizationId: string, projectId: string) =>
  get<ApiKey[]>(`/api/v1/organizations/${organizationId}/projects/${projectId}/api-keys`);

export const listSources = (organizationId: string, projectId: string) =>
  get<Source[]>(`/api/v1/organizations/${organizationId}/projects/${projectId}/sources`);

export const getSource = (organizationId: string, sourceId: string) =>
  get<SourceDetails>(
    `/api/v1/organizations/${organizationId}/sources/${encodeURIComponent(sourceId)}`,
  );
