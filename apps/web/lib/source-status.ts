export function sourceStatus(source: { enabled: boolean; hasSigningSecret: boolean }): string {
  if (!source.enabled) return 'Paused';
  return source.hasSigningSecret ? 'Receiving' : 'Needs a signing secret';
}
