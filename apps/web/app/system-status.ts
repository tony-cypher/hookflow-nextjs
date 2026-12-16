const apiUrl = process.env.API_URL ?? 'http://localhost:4000';

interface Readiness {
  checks: Record<string, string>;
}

export async function getSystemStatus(): Promise<{ name: string; ok: boolean }[]> {
  try {
    const response = await fetch(`${apiUrl}/health/ready`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(3_000),
    });
    const { checks } = (await response.json()) as Readiness;
    return [
      { name: 'API', ok: true },
      { name: 'Database', ok: checks.postgres === 'ok' },
      { name: 'Queue', ok: checks.redis === 'ok' },
    ];
  } catch {
    return [{ name: 'API', ok: false }];
  }
}
