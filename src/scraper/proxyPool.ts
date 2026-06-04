import { CFG } from "../config";

export type ProxyConfig = {
  server: string;
  username?: string;
  password?: string;
  raw: string;
};

function parseProxy(raw: string): ProxyConfig | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    const server = `${url.protocol}//${url.hostname}${url.port ? `:${url.port}` : ""}`;
    return {
      server,
      username: url.username || undefined,
      password: url.password || undefined,
      raw: trimmed,
    };
  } catch {
    return null;
  }
}

const pool = CFG.PROXY_POOL
  .split(/[\r\n,]+/)
  .map(parseProxy)
  .filter((p): p is ProxyConfig => Boolean(p));

export function getProxyPoolSize(): number {
  return pool.length;
}

export function pickProxy(seed?: string): ProxyConfig | null {
  if (!pool.length) return null;
  if (!CFG.PROXY_ROTATE_PER_SEARCH && seed) {
    let hash = 0;
    for (const ch of seed) hash = ((hash << 5) - hash) + ch.charCodeAt(0);
    return pool[Math.abs(hash) % pool.length];
  }
  return pool[Math.floor(Math.random() * pool.length)];
}
