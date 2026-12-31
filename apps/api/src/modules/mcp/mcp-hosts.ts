import { localhostAllowedHostnames, validateHostHeader } from '@modelcontextprotocol/server';

/**
 * MCP_ALLOWED_HOSTS: comma separated hostnames without port (an IPv6 address keeps its brackets, "[::1]").
 * Not set or empty: only localhost, 127.0.0.1 and [::1]. The check stops DNS rebinding: a web page cannot make a
 * browser send a request to /mcp under another host name.
 */
export function allowedMcpHosts(value: string | undefined): string[] {
  const hosts = (value ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter((host) => host !== '');
  return hosts.length > 0 ? hosts : localhostAllowedHostnames();
}

/** SDK helper `validateHostHeader`: port-agnostic, handles IPv6 brackets. Returns an error message, or null when the Host is allowed. */
export function hostProblem(hostHeader: string | undefined, allowed: string[]): string | null {
  const result = validateHostHeader(hostHeader, allowed);
  return result.ok ? null : result.message;
}
