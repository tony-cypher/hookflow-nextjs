interface ApiError {
  error?: string;
  fields?: { message: string }[];
}

/** Calls the HookFlow API from the browser. Throws a message that can be shown to the user. */
export async function send<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  body?: object,
): Promise<T> {
  const response = await fetch(url, {
    method,
    ...(body && {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  if (!response.ok) {
    const problem = (await response.json().catch(() => ({}))) as ApiError;
    throw new Error(
      problem.fields?.[0]?.message ?? problem.error ?? 'Something went wrong. Try again.',
    );
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}
