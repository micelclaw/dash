/** The artifact ID admitted by the personal OpenClaw file reader. */
export function isChatArtifactId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9:_-]{1,256}$/iu.test(value);
}
