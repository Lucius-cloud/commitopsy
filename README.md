# commitopsy
Find what changed before your deployment broke. Correlates GitHub Actions events with application-health regressions to build evidence-backed incident timelines.

## Development

You need Node.js 22 or later, Docker, and `apps/api/.env` (copy `apps/api/.env.example`).

```sh
npm install
docker compose up -d
npm run db:migrate
npm run dev
```

Open http://localhost:4000. The web app is served there and passes `/api` to the API on port 4001, so the browser uses one origin. Point webhook tunnels at port 4001.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Checks types in the API and the web app |
| `npm test` | Runs unit tests in both |
| `npm run test:integration` | Runs API tests against the local database |
| `npm run build` | Builds both |
| `npm run test:e2e` | Tests the built web app in Chrome; run the build first |
