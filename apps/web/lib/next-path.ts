/** Where to go after signing in. Only accepts paths on this site, never another website. */
export function nextPath(next: string | string[] | undefined): string {
  return typeof next === 'string' && /^\/(?![/\\])/.test(next) ? next : '/orgs';
}
