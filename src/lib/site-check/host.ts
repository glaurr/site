/*
  Turns whatever a visitor types ("Example.com", "https://example.com/about")
  into a bare host name, or null when it is not one. Path, query and case are
  dropped, so every way of writing the same site shares one cached result.

  Used by the browser to build the request and by the API to check it, so
  nothing here may depend on Node.
*/
const MAX_LENGTH = 2_048;
const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$/;

export function normalizeHost(input: string): string | null {
  const text = input.trim();
  if (text === "" || text.length > MAX_LENGTH) return null;

  const address = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(address)) return null;

  const { hostname, port, username, password } = new URL(address);
  if (port || username || password) return null;

  const host = hostname.replace(/\.$/, "");
  return HOST.test(host) ? host : null;
}
