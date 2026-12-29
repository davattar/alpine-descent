import os from 'node:os';

const IGNORED_PREFIXES = ['utun', 'awdl', 'llw', 'lo', 'bridge', 'docker', 'veth', 'tun', 'tap', 'vmnet'];
const PREFERRED_NAMES = ['en0', 'en1', 'wlan0', 'eth0', 'wlp'];

function isPrivateIpv4(address: string): boolean {
  return (
    address.startsWith('192.168.') ||
    address.startsWith('10.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(address)
  );
}

/**
 * Returns the best local LAN IPv4 address so mobile controllers on the same Wi-Fi
 * can connect over HTTPS/WSS.
 */
export function getLocalNetworkIp(): string {
  const interfaces = os.networkInterfaces();
  const candidates: Array<{ name: string; address: string; score: number }> = [];

  for (const [name, list] of Object.entries(interfaces)) {
    if (!list) continue;
    const lower = name.toLowerCase();
    if (IGNORED_PREFIXES.some((prefix) => lower.startsWith(prefix))) continue;

    for (const info of list) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (info.address.startsWith('169.254.')) continue;

      let score = 0;
      if (isPrivateIpv4(info.address)) score += 10;
      if (PREFERRED_NAMES.some((pref) => lower.startsWith(pref))) score += 20;
      if (lower === 'en0' || lower === 'wlan0') score += 5;

      candidates.push({ name, address: info.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address ?? '127.0.0.1';
}
