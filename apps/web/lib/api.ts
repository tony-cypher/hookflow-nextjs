import 'server-only';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { toQuery } from './query';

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
  oldSecretWorksUntil: string | null;
  signatureHeader: string | null;
  eventIdHeader: string | null;
}

export interface Destination {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  oldSecretWorksUntil: string | null;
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

export interface EventSummary {
  id: string;
  eventType: string | null;
  receivedAt: string;
  source: { id: string; name: string };
  /** The newest delivery to each destination. */
  deliveries: Delivery[];
}

export interface EventPage {
  events: EventSummary[];
  nextBefore: string | null;
  /** The dead letter queue. Deliveries to paused destinations cannot be replayed. */
  failedDeliveries: { total: number; replayable: number };
  retentionDays: number;
}

export interface Attempt {
  attemptNumber: number;
  statusCode: number | null;
  error: string | null;
  responseBody: string | null;
  durationMs: number;
  startedAt: string;
}

export interface DeliveryDetails extends Pick<
  Delivery,
  'id' | 'status' | 'attemptCount' | 'nextAttemptAt'
> {
  trigger: 'ingest' | 'replay';
  createdAt: string;
  /** Newest first. */
  attempts: Attempt[];
}

export interface EventDetails extends Pick<EventSummary, 'id' | 'eventType' | 'receivedAt'> {
  source: { id: string; name: string; projectId: string };
  headers: Record<string, string>;
  /** At most the first 64 KB. Null when it is not text. */
  body: string | null;
  bodyBytes: number;
  destinations: (Omit<Destination, 'oldSecretWorksUntil'> & {
    /** Newest first. */ deliveries: DeliveryDetails[];
  })[];
}

export interface SourceDetails extends Source {
  destinations: Destination[];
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
  // 400 means the URL contains something that cannot be an ID.
  if (response.status === 404 || response.status === 400) notFound();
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

export interface EventFilters {
  status?: string | undefined;
  sourceId?: string | undefined;
  q?: string | undefined;
  before?: string | undefined;
  limit?: string | undefined;
}

export const listEvents = (organizationId: string, projectId: string, filters: EventFilters) =>
  get<EventPage>(
    `/api/v1/organizations/${organizationId}/projects/${projectId}/events${toQuery(filters)}`,
  );

export const getEvent = (organizationId: string, eventId: string) =>
  get<EventDetails>(
    `/api/v1/organizations/${organizationId}/events/${encodeURIComponent(eventId)}`,
  );

export interface AuditEntry {
  id: string;
  actorEmail: string;
  action: string;
  target: string | null;
  createdAt: string;
}

export const listAuditLog = (organizationId: string, before: string | undefined) =>
  get<{ entries: AuditEntry[]; nextBefore: string | null }>(
    `/api/v1/organizations/${organizationId}/audit-log${toQuery({ before })}`,
  );
