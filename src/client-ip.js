// Адрес игрока. Сайт открывается через Cloudflare, поэтому Fly видит адрес Cloudflare, один на многих.
// Настоящий адрес лежит в CF-Connecting-IP; верим ему, только если запрос правда пришёл от Cloudflare.
import net from "node:net";

const CF = new net.BlockList();
for (const r of [
  "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "141.101.64.0/18",
  "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20", "197.234.240.0/22", "198.41.128.0/17",
  "162.158.0.0/15", "104.16.0.0/13", "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
]) { const [a, b] = r.split("/"); CF.addSubnet(a, Number(b), "ipv4"); }
for (const r of [
  "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32",
  "2a06:98c0::/29", "2c0f:f248::/32",
]) { const [a, b] = r.split("/"); CF.addSubnet(a, Number(b), "ipv6"); }

export function isCloudflare(ip) {
  const v = net.isIP(ip);
  return v ? CF.check(ip, v === 6 ? "ipv6" : "ipv4") : false;
}

// у IPv6 человеку выдают целую подсеть /64: считаем её одним адресом
function normalize(ip) {
  if (net.isIP(ip) !== 6) return ip;
  if (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(ip)) return ip.slice(7);
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const h = head ? head.split(":") : [];
  const t = ip.includes("::") && tail ? tail.split(":") : [];
  while (ip.includes("::") && h.length + t.length < 8) h.push("0");
  return h.concat(t).slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

export function clientIp(req) {
  const fly = String(req.headers["fly-client-ip"] || "").trim();
  if (!fly) return req.socket?.remoteAddress || "unknown";
  if (isCloudflare(fly)) {
    const real = String(req.headers["cf-connecting-ip"] || "").trim();
    if (net.isIP(real)) return normalize(real);
  }
  return normalize(fly);
}
