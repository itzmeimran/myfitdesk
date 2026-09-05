import type { SpanApi, SpanOperation } from "./types";

/**
 * Turns a raw Supabase HTTP request into the structural half of a span:
 * what was asked for, never what was asked *about*.
 *
 * The distinction matters because these spans are persisted and shown on a
 * dashboard. A PostgREST URL carries real user data in plain sight —
 * `members?phone=eq.%2B919812345678`, `select=...&email=eq.a@b.com`. So
 * every filter value is replaced by a token describing its *shape*
 * (`:uuid`, `:num`, `:date`, `:str`) before it is recorded. That keeps the
 * grouping key stable — the same query with different arguments produces
 * the same signature, which is exactly what an aggregate view needs — while
 * making the recorded span useless to anyone reading it for personal data.
 */

export type ParsedRequest = {
  api: SpanApi;
  operation: SpanOperation;
  resource: string;
  columns: string | null;
  embeds: string[];
  filters: string[];
  signature: string;
};

/** Query params PostgREST treats as modifiers rather than column filters. */
const NON_FILTER_PARAMS = new Set([
  "select",
  "order",
  "limit",
  "offset",
  "on_conflict",
  "columns",
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:[T ].*)?$/;

export function parseSupabaseRequest(
  rawUrl: string,
  method: string,
  headers: Headers,
): ParsedRequest {
  const url = new URL(rawUrl);
  const verb = method.toUpperCase();
  const prefer = headers.get("prefer") ?? "";

  // Supabase mounts each API under a fixed prefix on the project host.
  const path = url.pathname;
  const rest = path.match(/^\/rest\/v1\/(.*)$/);
  if (rest) {
    const target = rest[1];
    if (target.startsWith("rpc/")) {
      const fn = target.slice("rpc/".length);
      return finish({
        api: "rpc",
        operation: "rpc",
        resource: fn,
        ...parseQuery(url.searchParams),
      });
    }
    return finish({
      api: "rest",
      operation: restOperation(verb, prefer),
      resource: target || "(root)",
      ...parseQuery(url.searchParams),
    });
  }

  const auth = path.match(/^\/auth\/v1\/(.*)$/);
  if (auth) {
    return finish({
      api: "auth",
      operation: "auth",
      // Auth paths are fixed vocabulary (token, user, admin/generate_link…),
      // so the path itself is the resource. It carries no user data.
      resource: auth[1].replace(/\/+$/, "") || "(root)",
      columns: null,
      embeds: [],
      // `grant_type=password` etc. is a mode, not a value — worth keeping.
      filters: [...url.searchParams.keys()].sort().map((k) => `${k}`),
    });
  }

  const storage = path.match(/^\/storage\/v1\/(.*)$/);
  if (storage) {
    // Object paths embed a member id / filename. Keep only the bucket.
    const segments = storage[1].split("/").filter(Boolean);
    const bucketIndex = segments.indexOf("object") >= 0 ? segments.indexOf("object") + 1 : 0;
    const scope = segments.slice(0, bucketIndex + 1).join("/");
    return finish({
      api: "storage",
      operation: "other",
      resource: scope || "(root)",
      columns: null,
      embeds: [],
      filters: [],
    });
  }

  if (path.startsWith("/functions/v1/")) {
    return finish({
      api: "functions",
      operation: "other",
      resource: path.slice("/functions/v1/".length) || "(root)",
      columns: null,
      embeds: [],
      filters: [],
    });
  }

  if (path.startsWith("/realtime/v1")) {
    return finish({
      api: "realtime",
      operation: "other",
      resource: "realtime",
      columns: null,
      embeds: [],
      filters: [],
    });
  }

  return finish({
    api: "other",
    operation: "other",
    resource: path || "(root)",
    columns: null,
    embeds: [],
    filters: [],
  });
}

function finish(p: Omit<ParsedRequest, "signature">): ParsedRequest {
  const embeds = p.embeds.length ? `+${p.embeds.join("+")}` : "";
  const filters = p.filters.length ? `?${p.filters.join("&")}` : "";
  return { ...p, signature: `${p.operation} ${p.resource}${embeds}${filters}` };
}

/**
 * PostgREST distinguishes insert from upsert only by the Prefer header, and
 * a HEAD request with `count=` is a count rather than a read of rows.
 */
function restOperation(verb: string, prefer: string): SpanOperation {
  if (verb === "HEAD") return "count";
  if (verb === "GET") return prefer.includes("count=") ? "count" : "select";
  if (verb === "POST") return prefer.includes("merge-duplicates") ? "upsert" : "insert";
  if (verb === "PATCH" || verb === "PUT") return "update";
  if (verb === "DELETE") return "delete";
  return "other";
}

function parseQuery(params: URLSearchParams): Pick<
  ParsedRequest,
  "columns" | "embeds" | "filters"
> {
  const columns = params.get("select");
  const filters: string[] = [];

  for (const [key, value] of params) {
    if (NON_FILTER_PARAMS.has(key)) continue;
    // `or=(a.eq.1,b.eq.2)` / `and=(...)` — record the shape of the branch
    // count rather than trying to redact each nested operand separately.
    if (key === "or" || key === "and") {
      filters.push(`${key}(${countTopLevelBranches(value)})`);
      continue;
    }
    filters.push(`${key}=${redactValue(value)}`);
  }

  filters.sort();
  return { columns, embeds: columns ? parseEmbeds(columns) : [], filters };
}

/**
 * `members!inner(deleted_at)` in a select clause is a join. Which tables a
 * query pulls in is the single most useful thing to know when a read is
 * slow, so they are extracted rather than left buried in the select string.
 */
function parseEmbeds(select: string): string[] {
  const embeds: string[] = [];
  let token = "";
  for (const ch of select) {
    if (ch === "(") {
      const name = token.trim().split("!")[0].split(":").pop()?.trim();
      if (name) embeds.push(name);
      token = "";
    } else if (ch === ")" || ch === ",") {
      token = "";
    } else {
      token += ch;
    }
  }
  return [...new Set(embeds)];
}

function countTopLevelBranches(value: string): number {
  let depth = 0;
  let count = 1;
  for (const ch of value.replace(/^\(|\)$/g, "")) {
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) count += 1;
  }
  return count;
}

/**
 * `eq.7f3c…` becomes `eq.:uuid`. The operator survives (it decides whether
 * an index can be used); the operand never does.
 */
export function redactValue(raw: string): string {
  const dot = raw.indexOf(".");
  if (dot === -1) return shapeOf(raw);
  const head = raw.slice(0, dot);
  const rest = raw.slice(dot + 1);
  // `not.eq.x`, `not.is.null` — peel the negation and redact what follows.
  if (head === "not") return `not.${redactValue(rest)}`;
  if (head === "in") {
    const items = rest.replace(/^\(|\)$/g, "");
    return `in.:list(${items ? items.split(",").length : 0})`;
  }
  if (head === "is") return `is.${rest}`;
  return `${head}.${shapeOf(rest)}`;
}

function shapeOf(value: string): string {
  if (value === "") return ":empty";
  if (value === "null" || value === "true" || value === "false") return value;
  if (UUID.test(value)) return ":uuid";
  if (/^-?\d+(\.\d+)?$/.test(value)) return ":num";
  if (ISO_DATE.test(value)) return ":date";
  return ":str";
}
