# Commitopsy

**Find what changed before your deployment broke.**

Commitopsy checks your web addresses, and records deployments, workflow runs and pushes from GitHub. When an address stops answering, it shows what was deployed in the fifteen minutes before, with the evidence for every link.

## Why it exists

An uptime monitor tells you *that* something broke. GitHub tells you *what* changed. Somebody still has to put the two next to each other, usually at a bad moment.

Commitopsy does that, and it is strict about what it claims. "Deployed three minutes earlier" is timing, not proof, so every investigation says **Cause: Not established**. When evidence is missing or two deployments fit equally well, it says that too.

## How it works

1. **Watch.** Every endpoint is checked each 30 seconds or more. Two failed checks in a row open an incident, and two healthy ones close it.
2. **Record.** A GitHub App sends signed webhooks for pushes, workflow runs and deployments. Only repositories you connected are stored.
3. **Link.** You say which repository, workflow and environment deploy an endpoint.
4. **Compare.** For an incident, Commitopsy looks for successful deployments to that environment in the 15 minutes before the first failure, and for the workflow runs behind them. A deployment that was still going out when the failure began counts too, if GitHub reports its success within 15 minutes.
5. **Show.** You get a timeline you can rewind, the suspects, and how each one is linked: named by GitHub, the same commit only, or not recorded. The incident is also itemised as a receipt you can copy into a chat or a postmortem.
6. **Explain.** Every deployment near the failure gets the same seven checks, and you can open each one to see what passed and what didn't: wrong environment, four minutes too early, or a time that was never recorded. The answer is worked out from those checks, so it can't disagree with them.

Workspace owners can also get an email when an incident opens and when it closes.

| Part | Made with |
| --- | --- |
| API and health checker | Node.js, Express, PostgreSQL, Drizzle, Better Auth, Zod |
| Web app | React, TanStack Router and Query, Tailwind CSS, Three.js |
| Tests | Vitest, Playwright, axe |

[docs/architecture.md](docs/architecture.md) explains the decisions behind it.

## Run it on your computer

You need Node.js 22 or later, Docker, and a [GitHub OAuth app](https://github.com/settings/developers) whose callback URL is your local web address followed by `/api/auth/callback/github`.

Copy `apps/api/.env.example` to `apps/api/.env` and fill it in. The GitHub App and email parts are optional here. Then:

```sh
npm install
docker compose up -d
npm run dev
```

Open the web address it prints. The overview guides you through the first steps, and has test addresses that always answer, always fail, or fail at random. **Guide** in the top bar explains every page.

The web app passes `/api` to the API on port 4001. Point webhook tunnels at port 4001.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Checks types in the API and the web app |
| `npm test` | Runs unit tests in both |
| `npm run test:integration` | Runs API tests against the local database |
| `npm run build` | Builds both |
| `npm run test:e2e` | Tests the built web app in Chrome; run the build first |

The same checks run on GitHub for every push to `main` and every pull request.

## Put it online

[`render.yaml`](render.yaml) describes one free service on Render that serves the API, the health checker and the web app. The database is on Supabase. Both have a free plan that is enough for this. Database migrations run when the server starts.

1. **Database.** Create a project on [Supabase](https://supabase.com) in Singapore, with the **Data API** off: Commitopsy doesn't use it, and it is a second way into the tables. Choose **Connect**, copy the **Session pooler** address, and put the password in it. The direct address doesn't work from Render. Add `?uselibpqcompat=true&sslmode=require` at the end, so the connection is encrypted.
2. **Service.** On [Render](https://render.com), choose **New > Blueprint** and pick this repository. Paste the database address as `DATABASE_URL`, and write `later` for every GitHub value. The first deployment fails, because Commitopsy doesn't start in production without a GitHub App. That is expected: you now have the address of the service.
3. **Sign-in.** Create a [GitHub OAuth app](https://github.com/settings/developers) for that address, with the callback URL `https://<address>/api/auth/callback/github`. Its ID and secret are `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.
4. **GitHub App.** Create a [GitHub App](https://github.com/settings/apps) with these settings:

   | Setting | Value |
   | --- | --- |
   | Homepage URL | `https://<address>` |
   | Callback URL | `https://<address>/api/github-app/oauth/callback` |
   | Request user authorization during installation | Off |
   | Setup URL | `https://<address>/api/github-app/setup`, with "Redirect on update" on |
   | Webhook URL | `https://<address>/api/webhooks/github` |
   | Webhook secret | The value Render generated for `GITHUB_WEBHOOK_SECRET` |
   | Repository permissions | Read-only: Actions, Contents, Deployments |
   | Events | Push, Workflow run, Deployment, Deployment status |
   | Where can this GitHub App be installed? | Any account. Otherwise only you can connect repositories |

   Its slug, client ID, client secret and private key are the four `GITHUB_APP_` values. Paste the whole `.pem` file as the private key.
5. **Deploy again** on Render. Render waits for the checks on GitHub before it deploys later commits.
6. **Keep it awake.** Render stops a free service after 15 minutes without visitors. Let [UptimeRobot](https://uptimerobot.com) open `https://<address>/health/live` every 5 minutes. A month has at most 744 hours, and Render gives 750 for free.
7. **Emails** (optional). Add `RESEND_API_KEY` and `ALERT_EMAIL_FROM` together. Without a domain of your own, use `Commitopsy <onboarding@resend.dev>`, which only reaches the address of your [Resend](https://resend.com) account.

To see it work with real deployments, set up the [breakable site](examples/breakable-site/README.md): deleting one file makes its health page fail right after a deployment.

## Limits

- **Free hosting can stop.** If nothing keeps the service awake, Render stops it, and nothing is checked meanwhile. Webhooks sent then can be lost. They can be sent again from the GitHub App's **Advanced** page. For real monitoring, use a paid service.
- **One place, one process.** Checks come from a single server, so a network problem there looks like an outage.
- **GitHub deployments only.** Something that changed elsewhere, such as a database or a DNS record, isn't seen.
- **A slow failure can be missed.** A deployment that breaks something after 20 minutes is outside the 15-minute window.
- **Ten active endpoints** per workspace.
- **Health checks are deleted after 14 days**, except around incidents.
- **240 requests a minute** for each person, counted in the memory of the one server.

## Ideas for later

Inviting people to a workspace, a window that can be changed per endpoint, checks from several places, deleting your own account, and a public demo workspace.
