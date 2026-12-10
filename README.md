# VELOURA workspaces

Premium TikTok Shop creator video packages platform: marketing API, client dashboard, and admin console.

## Run locally

Requires Node.js 20+.

```bash
npm start          # http://127.0.0.1:8081
npm run dev        # auto-reload on changes
```

- Client dashboard: `http://127.0.0.1:8081/dashboard.html`
- Admin console: `http://127.0.0.1:8081/admin.html`

On Windows you can also double-click `start-workspaces.bat`.

## Configuration

Copy `.env.example` to `.env` and set your values. The defaults for the admin login are demo-only — set `VELOURA_ADMIN_PASSWORD` for anything beyond local testing.

AI provider keys are configured at runtime in the admin Integrations screen and stored in `data/settings.json`. That file is gitignored because it can contain live credentials; it is created on first run.

## Data

State is persisted as JSON files under `data/` (gitignored). To create demo data:

```bash
npm run seed:all
```

## Tests

```bash
npm test
```
