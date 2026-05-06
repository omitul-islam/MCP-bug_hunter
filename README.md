# incident-mcp

incident-mcp is an MCP server that lets AI assistants investigate production incidents autonomously — fetching error logs from Grafana Loki and correlating them with recent GitHub merges to pinpoint which PR caused the issue, without any manual digging.

## How it works

You ask your AI assistant something like:

> "What went wrong in the last 2 hours?"

It then:
1. Pulls error logs from Grafana Loki
2. Checks what got merged around that time on GitHub
3. Tells you which PR is most likely the culprit

## Tools

| Tool | What it does |
|------|-------------|
| `get_breaking_logs` | Fetches error and critical logs from Grafana Loki for a given time range |
| `get_recent_merges` | Fetches recently merged pull requests from GitHub within a time range |

## Prerequisites

- Node.js 18+
- A running Grafana instance with Loki
- A GitHub account with a personal access token

## Setup

### 1. Clone the repo

```bash
git clone https://github.com/omitul-islam/MCP-bug_hunter.git
cd MCP-bug_hunter
```

### 2. Install dependencies

```bash
npm install
```

### 3. Create your `.env` file

```bash
cp .env.example .env
```

Then fill in your values:

```env
GRAFANA_URL=http://localhost:3000
GRAFANA_TOKEN=your_grafana_token
GITHUB_TOKEN=your_github_token
```

> **Don't have tokens yet?** See [Getting your tokens](#getting-your-tokens) below.

### 4. Build

```bash
npm run build
```

### 5. Connect to your AI assistant

**Claude Code** — add to `~/.claude/mcp.json`:

```json
{
  "mcpServers": {
    "incident-mcp": {
      "command": "node",
      "args": ["/full/path/to/MCP-bug_hunter/dist/index.js"]
    }
  }
}
```

**Cursor** — add to `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "incident-mcp": {
      "command": "node",
      "args": ["/full/path/to/MCP-bug_hunter/dist/index.js"]
    }
  }
}
```

> Find your full path by running `pwd` inside the project folder.

### 6. Restart your AI assistant

That's it. You should see `incident-mcp` connected in your assistant's MCP settings.

---

## Getting your tokens

**Grafana token:**
1. Open Grafana → Profile → Service Accounts
2. Create a new service account with Viewer role
3. Generate a token and copy it

**GitHub token:**
1. Go to GitHub → Settings → Developer Settings → Personal Access Tokens
2. Generate a new token (classic)
3. Select `repo` scope
4. Copy the token

---

## Testing locally

Run the MCP Inspector to test tools without an AI assistant:

```bash
npx @modelcontextprotocol/inspector node dist/index.js
```

Open `http://localhost:5173` in your browser and call the tools directly.

---

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `GRAFANA_URL` | No | `http://localhost:3000` | Your Grafana instance URL |
| `GRAFANA_TOKEN` | Yes | — | Grafana service account token |
| `GITHUB_TOKEN` | Yes | — | GitHub personal access token |

---

## License

MIT
