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

## Free AI engine (Colab / Kaggle)

All AI runs on free open-source models. Open `notebooks/veloura-engine.ipynb` in Google Colab or Kaggle, choose a GPU runtime, add the secrets `VELOURA_URL` and `VELOURA_ENGINE_TOKEN`, then Run all. The notebook starts ComfyUI (LTX-Video / Wan 2.1) and Ollama (Qwen 2.5), opens Cloudflare tunnels and registers them with Veloura at `POST /api/ai/engines/register`.

- Set `VELOURA_ENGINE_TOKEN` on the server to the same value.
- Veloura must be reachable from the internet for the notebook to register (for a local install, run `cloudflared tunnel --url http://127.0.0.1:8081` and use that address as `VELOURA_URL`).
- Free sessions end after about 12 hours; re-run the notebook and it reconnects itself. Demo mode covers the gaps.
- Google Veo is kept as an opt-in paid premium engine (`GOOGLE_AI_API_KEY`). It is never chosen automatically.
