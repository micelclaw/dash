export const CLAW_SCHEME = 'claw://';

export function parseClawHref(href: string | null | undefined): { domain: string; id: string } | null {
  if (!href || !href.startsWith(CLAW_SCHEME)) return null;
  const [domain, ...rest] = href.slice(CLAW_SCHEME.length).split('/');
  const id = rest.join('/');
  if (!domain || !id) return null;
  return { domain, id };
}

