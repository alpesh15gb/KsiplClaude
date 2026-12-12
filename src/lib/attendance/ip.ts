// Allowed source IPs for a biometric connection: exact IPv4/IPv6 or IPv4 CIDR ("203.0.113.0/24").

const V4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const V6 = /^[0-9a-f:]+$/i;

export function isValidIpRule(rule: string): boolean {
  const [ip, bits, extra] = rule.split("/");
  if (extra !== undefined) return false;
  if (V4.test(ip)) return bits === undefined || (/^\d{1,2}$/.test(bits) && Number(bits) <= 32);
  return bits === undefined && V6.test(ip) && ip.includes(":");
}

const v4num = (ip: string) => ip.split(".").reduce((n, o) => n * 256 + Number(o), 0);

export function ipAllowed(ip: string | null, rules: string[]): boolean {
  if (!rules.length) return true;
  if (!ip) return false;
  const addr = ip.replace(/^::ffff:/i, "");
  return rules.some((rule) => {
    const [base, bits] = rule.split("/");
    if (bits === undefined) return base.toLowerCase() === addr.toLowerCase();
    if (!V4.test(addr) || !V4.test(base)) return false;
    const b = Number(bits);
    if (b === 0) return true;
    const mask = 2 ** 32 - 2 ** (32 - b);
    return (v4num(addr) & mask) >>> 0 === (v4num(base) & mask) >>> 0;
  });
}
