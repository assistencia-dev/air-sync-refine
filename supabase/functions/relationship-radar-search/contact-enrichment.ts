const EMAIL_PATTERN = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+/gi;
const BRAZIL_PHONE_PATTERN = /(?:0(?:800|300)[\s.-]?[0-9]{3}[\s.-]?[0-9]{4}|(?:4004|3003)[\s.-]?[0-9]{4}|(?:\+?55[\s().-]*)?(?:\(?[1-9][0-9]\)?[\s.-]*)?(?:9[0-9]{4}|[2-5][0-9]{3})[\s.-]?[0-9]{4})/g;
const CONTACT_HINT = /contato|contact|fale[-_\s]?conosco|atendimento|sac|sobre[-_\s]?nos/i;
const MAX_HTML_BYTES = 384 * 1024;
const PAGE_TIMEOUT_MS = 4_000;

export type ExtractedContactDetails = {
  email: string;
  phone: string;
  emailSourceUrl: string;
  phoneSourceUrl: string;
};

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#(\d+);?/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);?/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&commat;/gi, "@")
    .replace(/&period;/gi, ".")
    .replace(/&plus;/gi, "+")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s*(?:\[at\]|\(at\)|\s+at\s+)\s*/gi, "@")
    .replace(/\s*(?:\[dot\]|\(dot\)|\s+dot\s+)\s*/gi, ".");
}

function normalizeBrazilPhone(value: string): string {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("55") && (digits.length === 12 || digits.length === 13)) digits = digits.slice(2);
  if (digits.length === 11 && /^(?:0800|0300)\d{7}$/.test(digits)) return digits;
  if (digits.length === 8 && /^(?:4004|3003)\d{4}$/.test(digits)) return digits;
  if (digits.length !== 10 && digits.length !== 11) return "";
  if (digits.slice(0, 2) === "00") return "";
  const subscriber = digits.slice(2);
  if (digits.length === 11 && subscriber[0] !== "9") return "";
  if (digits.length === 10 && !/[2-5]/.test(subscriber[0] ?? "")) return "";
  return digits;
}

export function extractPublicEmailsAndPhones(value: string): { email: string; phone: string } {
  const structuredData = [...value.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)]
    .map((match) => match[1] ?? "");
  const contactAttributes = [...value.matchAll(/(?:href|content|data-email|data-phone)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)]
    .map((match) => match[1] ?? match[2] ?? "");
  const visibleText = value.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  const text = decodeHtmlEntities([visibleText, ...structuredData, ...contactAttributes].join(" "));
  const emails = [...text.matchAll(EMAIL_PATTERN)]
    .map((match) => match[0].replace(/[.,;:]+$/, "").toLowerCase())
    .filter((email) => !/\.(?:png|jpe?g|gif|svg|webp|css|js)$/i.test(email))
    .filter((email) => !/(?:example|sentry|wixpress|wordpress)\.(?:com|net)$/i.test(email.split("@")[1] ?? ""));
  const phoneMatches = text.match(BRAZIL_PHONE_PATTERN) ?? [];
  const phones = phoneMatches.map(normalizeBrazilPhone).filter(Boolean);
  return { email: emails[0] ?? "", phone: phones[0] ?? "" };
}

function publicHttpsUrl(value: string, base?: string): URL | null {
  try {
    const url = base ? new URL(value, base) : new URL(value);
    const hostname = url.hostname.toLowerCase();
    if (url.protocol === "http:") url.protocol = "https:";
    if (url.protocol !== "https:" || url.username || url.password) return null;
    if (!hostname.includes(".") || hostname.endsWith(".") || /^(?:localhost|.*\.localhost|.*\.(?:local|internal|test|invalid))$/.test(hostname)) return null;
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname) || hostname.includes(":")) return null;
    if (/(?:^|\.)(?:nip\.io|sslip\.io|xip\.io)$/.test(hostname)) return null;
    if (url.port && url.port !== "443") return null;
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

export function findPublicContactPageUrls(html: string, baseUrl: string, maxPages = 2): string[] {
  const base = publicHttpsUrl(baseUrl);
  if (!base || maxPages < 1) return [];
  const candidates: string[] = [];
  const seen = new Set<string>([base.toString()]);
  const anchorPattern = /<a\b[^>]*href=(?:"([^"]*)"|'([^']*)'|([^>\s]+))[^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(anchorPattern)) {
    const href = match[1] ?? match[2] ?? match[3] ?? "";
    const label = (match[4] ?? "").replace(/<[^>]+>/g, " ");
    if (!CONTACT_HINT.test(href) && !CONTACT_HINT.test(label)) continue;
    const target = publicHttpsUrl(href, base.toString());
    if (!target || target.hostname.replace(/^www\./, "") !== base.hostname.replace(/^www\./, "")) continue;
    const normalized = target.toString();
    if (!seen.has(normalized)) {
      seen.add(normalized);
      candidates.push(normalized);
    }
    if (candidates.length >= maxPages) break;
  }
  if (candidates.length === 0) {
    for (const path of ["/contato", "/fale-conosco", "/contact"]) {
      const target = publicHttpsUrl(path, base.toString());
      if (target && !seen.has(target.toString())) {
        candidates.push(target.toString());
        if (candidates.length >= maxPages) break;
      }
    }
  }
  return candidates;
}

async function fetchLimitedHtml(url: URL): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      redirect: "manual",
      signal: controller.signal,
      headers: {
        "accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
        "user-agent": "DBSAirLeadRadar/1.0 (+https://air-sync-refine.lovable.app)",
      },
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (location) {
        const redirect = publicHttpsUrl(location, url.toString());
        if (redirect && redirect.hostname.replace(/^www\./, "") === url.hostname.replace(/^www\./, "")) {
          return await fetchRedirectHtml(redirect);
        }
      }
      return "";
    }
    if (!response.ok || !/^(?:text\/html|application\/xhtml\+xml)/i.test(response.headers.get("content-type") ?? "")) return "";
    const declaredLength = Number(response.headers.get("content-length") ?? 0);
    if (declaredLength > MAX_HTML_BYTES || !response.body) return "";
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let total = 0;
    let result = "";
    while (total < MAX_HTML_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = MAX_HTML_BYTES - total;
      const chunk = value.subarray(0, remaining);
      total += chunk.byteLength;
      result += decoder.decode(chunk, { stream: true });
      if (chunk.byteLength < value.byteLength) {
        await reader.cancel();
        break;
      }
    }
    result += decoder.decode();
    return result;
  } catch {
    return "";
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchRedirectHtml(url: URL): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS);
  try {
    const response = await fetch(url.toString(), {
      method: "GET",
      redirect: "error",
      signal: controller.signal,
      headers: {
        "accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
        "user-agent": "DBSAirLeadRadar/1.0 (+https://air-sync-refine.lovable.app)",
      },
    });
    if (!response.ok || !/^(?:text\/html|application\/xhtml\+xml)/i.test(response.headers.get("content-type") ?? "")) return "";
    const declaredLength = Number(response.headers.get("content-length") ?? 0);
    if (declaredLength > MAX_HTML_BYTES || !response.body) return "";
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let total = 0;
    let result = "";
    while (total < MAX_HTML_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, MAX_HTML_BYTES - total);
      total += chunk.byteLength;
      result += decoder.decode(chunk, { stream: true });
      if (chunk.byteLength < value.byteLength) {
        await reader.cancel();
        break;
      }
    }
    return result + decoder.decode();
  } catch {
    return "";
  } finally {
    clearTimeout(timeout);
  }
}

export async function enrichPublicWebsiteContacts(website: string): Promise<ExtractedContactDetails> {
  const empty: ExtractedContactDetails = { email: "", phone: "", emailSourceUrl: "", phoneSourceUrl: "" };
  const homepageUrl = publicHttpsUrl(website);
  if (!homepageUrl) return empty;
  const homepage = await fetchLimitedHtml(homepageUrl);
  if (!homepage) return empty;
  let details = extractPublicEmailsAndPhones(homepage);
  const result = { ...empty };
  if (details.email) {
    result.email = details.email;
    result.emailSourceUrl = homepageUrl.toString();
  }
  if (details.phone) {
    result.phone = details.phone;
    result.phoneSourceUrl = homepageUrl.toString();
  }
  if (result.email && result.phone) return result;
  const contactUrls = findPublicContactPageUrls(homepage, homepageUrl.toString(), 2);
  for (const contactUrl of contactUrls) {
    const contactHtml = await fetchLimitedHtml(new URL(contactUrl));
    if (!contactHtml) continue;
    details = extractPublicEmailsAndPhones(contactHtml);
    if (!result.email && details.email) {
      result.email = details.email;
      result.emailSourceUrl = contactUrl;
    }
    if (!result.phone && details.phone) {
      result.phone = details.phone;
      result.phoneSourceUrl = contactUrl;
    }
    if (result.email && result.phone) break;
  }
  return result;
}
