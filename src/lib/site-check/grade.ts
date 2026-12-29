import type { IncomingHttpHeaders } from "node:http";

/*
  Turns what a site answered into findings and a grade. Pure: no requests, no
  clock, so every rule can be tested with a plain object.

  Each check is worth points, 100 in total. A warning earns half. A site
  without working HTTPS is always an F, whatever else it gets right, because
  anyone on the network could strip the other protections.

  Findings carry ids and not sentences; the page has the text for each one in
  both languages.
*/
const POINTS = {
  https: 25,
  redirect: 15,
  hsts: 15,
  csp: 15,
  nosniff: 10,
  framing: 10,
  referrer: 5,
  cookies: 5,
} as const;

const GRADES = [
  ["A", 90],
  ["B", 75],
  ["C", 60],
  ["D", 40],
] as const;

const EXPIRES_SOON_DAYS = 14;
const HSTS_MIN_SECONDS = 180 * 24 * 60 * 60;
const LEAKY_REFERRER = new Set(["unsafe-url", "no-referrer-when-downgrade"]);

export type CheckId = keyof typeof POINTS;
export type Result = "pass" | "warn" | "fail";
export type Grade = (typeof GRADES)[number][0] | "F";
export type Finding = { id: CheckId; result: Result };

export type SiteFacts = {
  https: "valid" | "certificate" | "missing";
  certificateDays: number | null;
  redirectsToHttps: boolean;
  headers: IncomingHttpHeaders | null;
};

export function gradeSite(facts: SiteFacts): {
  grade: Grade;
  findings: Finding[];
} {
  const findings: Finding[] = [
    { id: "https", result: checkHttps(facts) },
    { id: "redirect", result: facts.redirectsToHttps ? "pass" : "fail" },
  ];

  if (facts.headers) {
    const { headers } = facts;
    const csp = parseCsp(headers["content-security-policy"]);

    findings.push(
      {
        id: "hsts",
        result: facts.https === "valid" ? checkHsts(headers) : "fail",
      },
      { id: "csp", result: checkCsp(csp, headers) },
      { id: "nosniff", result: checkNosniff(headers) },
      { id: "framing", result: checkFraming(csp, headers) },
      { id: "referrer", result: checkReferrer(headers) },
      { id: "cookies", result: checkCookies(headers["set-cookie"] ?? []) },
    );
  }

  return { grade: toGrade(facts, findings), findings };
}

function toGrade(facts: SiteFacts, findings: Finding[]): Grade {
  if (facts.https !== "valid") return "F";

  const score = findings.reduce((total, { id, result }) => {
    const share = result === "pass" ? 1 : result === "warn" ? 0.5 : 0;
    return total + POINTS[id] * share;
  }, 0);

  return GRADES.find(([, minimum]) => score >= minimum)?.[0] ?? "F";
}

function checkHttps({ https, certificateDays }: SiteFacts): Result {
  if (https !== "valid") return "fail";
  const expiresSoon =
    certificateDays !== null && certificateDays < EXPIRES_SOON_DAYS;
  return expiresSoon ? "warn" : "pass";
}

function checkHsts(headers: IncomingHttpHeaders): Result {
  const value = headers["strict-transport-security"] ?? "";
  const seconds = Number(/max-age\s*=\s*"?(\d+)/i.exec(value)?.[1] ?? 0);

  if (seconds === 0) return "fail";
  return seconds >= HSTS_MIN_SECONDS ? "pass" : "warn";
}

function parseCsp(header: string | string[] | undefined): Map<string, string[]> {
  const directives = new Map<string, string[]>();

  for (const part of String(header ?? "").split(/[;,]/)) {
    const [name, ...values] = part.trim().toLowerCase().split(/\s+/);
    if (name && !directives.has(name)) directives.set(name, values);
  }

  return directives;
}

function checkCsp(
  csp: Map<string, string[]>,
  headers: IncomingHttpHeaders,
): Result {
  if (csp.size === 0) {
    return headers["content-security-policy-report-only"] ? "warn" : "fail";
  }

  const scripts = csp.get("script-src") ?? csp.get("default-src");
  if (!scripts) return "warn";

  const strict = scripts.some((source) => /^'(nonce|sha\d+)-/.test(source));
  const loose =
    scripts.includes("*") || (scripts.includes("'unsafe-inline'") && !strict);
  return loose ? "warn" : "pass";
}

function checkNosniff(headers: IncomingHttpHeaders): Result {
  const value = String(headers["x-content-type-options"] ?? "");
  return value.trim().toLowerCase().startsWith("nosniff") ? "pass" : "fail";
}

function checkFraming(
  csp: Map<string, string[]>,
  headers: IncomingHttpHeaders,
): Result {
  const ancestors = csp.get("frame-ancestors");
  if (ancestors) return ancestors.includes("*") ? "fail" : "pass";

  const value = String(headers["x-frame-options"] ?? "");
  return /^\s*(deny|sameorigin)\b/i.test(value) ? "pass" : "fail";
}

function checkReferrer(headers: IncomingHttpHeaders): Result {
  const policy = String(headers["referrer-policy"] ?? "")
    .toLowerCase()
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .at(-1);

  if (!policy) return "warn";
  return LEAKY_REFERRER.has(policy) ? "fail" : "pass";
}

function checkCookies(cookies: string[]): Result {
  const attributes = cookies.map((cookie) =>
    cookie
      .split(";")
      .slice(1)
      .map((part) => part.trim().toLowerCase().split("=")[0].trim()),
  );

  if (attributes.some((names) => !names.includes("secure"))) return "fail";

  const complete = attributes.every(
    (names) => names.includes("httponly") && names.includes("samesite"),
  );
  return complete ? "pass" : "warn";
}
