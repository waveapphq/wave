/** Open TCP connects from the shard to one address, read from /proc/net/tcp, which the backend beside the spec shares. */

import fs from 'fs'

/** A private address no route reaches, so a connect to it hangs. */
export const HANGING_HOST = '10.255.255.1'

const SYN_SENT = '02'

/** The IPv4 address and port as /proc/net/tcp writes them: little-endian hex, then the port in hex. */
function procAddress(host: string, port: number): string {
  const hex = host
    .split('.')
    .map((part) => Number(part).toString(16).padStart(2, '0'))
    .reverse()
    .join('')
    .toUpperCase()
  return `${hex}:${port.toString(16).padStart(4, '0').toUpperCase()}`
}

/** How many sockets are still trying to connect to `host:port`. */
export function connectsInFlight(host: string, port: number): number {
  const target = procAddress(host, port)
  const lines = fs.readFileSync('/proc/net/tcp', 'utf-8').split('\n').slice(1)
  return lines.filter((line) => {
    const fields = line.trim().split(/\s+/)
    return fields[2] === target && fields[3] === SYN_SENT
  }).length
}
