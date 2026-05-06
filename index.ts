import dotenv from "dotenv";
import { resolve } from "path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import axios, { AxiosInstance } from "axios";

// ============================================================
// ENV SETUP
// ============================================================

dotenv.config({ path: resolve(process.cwd(), ".env") });
const nodeEnv = process.env.NODE_ENV?.trim();
if (nodeEnv) {
  dotenv.config({ path: resolve(process.cwd(), `.env.${nodeEnv}`), override: true });
}

// ============================================================
// CONSTANTS
// ============================================================

const GRAFANA_URL = process.env.GRAFANA_URL ?? "http://localhost:3000";
const GRAFANA_TOKEN = process.env.GRAFANA_TOKEN ?? "";
const GITHUB_TOKEN = process.env.GITHUB_TOKEN ?? "";
const LOKI_NS_MULTIPLIER = 1_000_000;
const LOKI_LIMIT = 100;
const REQUEST_TIMEOUT_MS = 15_000;

// ============================================================
// TYPES
// ============================================================

interface TimeRange {
  from: string;
  to: string;
}

interface LokiStream {
  stream: Record<string, string>;
  values: [string, string][];
}

interface LokiResponse {
  data: {
    result: LokiStream[];
  };
}

interface GrafanaLogEntry {
  timestamp: string;
  log: string;
  labels: Record<string, string>;
}

interface GitHubPR {
  number: number;
  title: string;
  merged_at: string | null;
  user: { login: string };
  html_url: string;
  changed_files?: number;
}

interface MergedPR {
  number: number;
  title: string;
  author: string;
  merged_at: string;
  url: string;
}

type ToolResponse = {
  content: Array<{ type: "text"; text: string }>;
};

// ============================================================
// HTTP CLIENT
// ============================================================

const http: AxiosInstance = axios.create({ timeout: REQUEST_TIMEOUT_MS });

// ============================================================
// UTILS
// ============================================================

const toIso = (tsNs: string): string =>
  new Date(parseInt(tsNs, 10) / LOKI_NS_MULTIPLIER).toISOString();

const toLokiNs = (iso: string): number =>
  new Date(iso).getTime() * LOKI_NS_MULTIPLIER;

const isValidRange = ({ from, to }: TimeRange): boolean => {
  const f = new Date(from);
  const t = new Date(to);
  return !isNaN(f.getTime()) && !isNaN(t.getTime()) && f <= t;
};

const ok = (payload: unknown): ToolResponse => ({
  content: [
    {
      type: "text",
      text: typeof payload === "string" ? payload : JSON.stringify(payload, null, 2),
    },
  ],
});

const err = (prefix: string, error: unknown): ToolResponse =>
  ok(`${prefix}: ${error instanceof Error ? error.message : String(error)}`);

// ============================================================
// MCP SERVER
// ============================================================

const server = new McpServer({ name: "incident-mcp", version: "1.0.0" });

// ============================================================
// TOOL 1: Fetch error logs from Grafana Loki
// ============================================================

server.tool(
  "get_breaking_logs",
  "Fetches error and critical logs from Grafana Loki for a given time range",
  {
    from: z.string().describe("Start time in ISO format e.g. 2024-01-01T00:00:00Z"),
    to: z.string().describe("End time in ISO format"),
    service: z.string().optional().describe("Optional service name to filter logs"),
  },
  async ({ from, to, service }): Promise<ToolResponse> => {
    if (!isValidRange({ from, to })) {
      return ok("Invalid time range: 'from' must be before 'to' and both must be valid ISO timestamps.");
    }

    try {
      // If service is provided, scope the query to that service label; otherwise query all jobs
      const query = service
        ? `{service="${service}"} |~ "(?i)error|critical"`
        : `{job=~".+"} |~ "(?i)error|critical"`;

      const { data } = await http.get<LokiResponse>(
        `${GRAFANA_URL}/loki/api/v1/query_range`,
        {
          headers: { Authorization: `Bearer ${GRAFANA_TOKEN}` },
          params: {
            query,
            start: toLokiNs(from),
            end: toLokiNs(to),
            limit: LOKI_LIMIT,
          },
        }
      );

      const logs: GrafanaLogEntry[] = (data.data?.result ?? []).flatMap(
        (stream: LokiStream) =>
          stream.values.map(([ts, line]) => ({
            timestamp: toIso(ts),
            log: line,
            labels: stream.stream,
          }))
      );

      return ok({ total: logs.length, logs });
    } catch (error) {
      return err("Failed to fetch Grafana logs", error);
    }
  }
);

// ============================================================
// TOOL 2: Fetch recently merged pull requests from GitHub
// ============================================================

server.tool(
  "get_recent_merges",
  "Fetches recently merged pull requests from GitHub within a time range",
  {
    owner: z.string().describe("GitHub repository owner"),
    repo: z.string().describe("GitHub repository name"),
    from: z.string().describe("Start time in ISO format"),
    to: z.string().describe("End time in ISO format"),
  },
  async ({ owner, repo, from, to }): Promise<ToolResponse> => {
    if (!isValidRange({ from, to })) {
      return ok("Invalid time range: 'from' must be before 'to' and both must be valid ISO timestamps.");
    }

    try {
      const { data } = await http.get<GitHubPR[]>(
        `https://api.github.com/repos/${owner}/${repo}/pulls`,
        {
          headers: {
            Authorization: `Bearer ${GITHUB_TOKEN}`,
            Accept: "application/vnd.github.v3+json",
          },
          params: { state: "closed", sort: "updated", direction: "desc", per_page: 50 },
        }
      );

      const fromDate = new Date(from);
      const toDate = new Date(to);

      // Keep only PRs that were actually merged (not just closed) within the given time range
      const mergedPRs: MergedPR[] = data
        .filter((pr): pr is GitHubPR & { merged_at: string } => {
          if (!pr.merged_at) return false;
          const mergedAt = new Date(pr.merged_at);
          return mergedAt >= fromDate && mergedAt <= toDate;
        })
        .map((pr) => ({
          number: pr.number,
          title: pr.title,
          author: pr.user.login,
          merged_at: pr.merged_at,
          url: pr.html_url,
        }));

      return ok({ total: mergedPRs.length, mergedPRs });
    } catch (error) {
      return err("Failed to fetch GitHub PRs", error);
    }
  }
);

// ============================================================
// START
// ============================================================

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // stdout is reserved for the MCP protocol, so we log to stderr instead
  console.error("Incident MCP server running...");
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});