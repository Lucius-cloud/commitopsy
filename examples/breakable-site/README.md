# Breakable site

A tiny site for trying Commitopsy with real deployments. Deleting one file makes its health page fail right after a deployment.

## Set it up

1. Create a new public repository on GitHub, for example `breakable-site`.
2. Copy everything in this folder into it, including the hidden `.github` folder. Don't push yet.
3. In the repository, open **Settings > Pages** and set **Source** to **GitHub Actions**.
4. Push to `main`. When the **Deploy site** workflow is done, `https://<your-name>.github.io/breakable-site/health/` shows "OK". Include the last `/`: without it, GitHub redirects, and Commitopsy counts a redirect as a failure.

## Connect it to Commitopsy

1. Add that address as an endpoint, checked every 30 seconds.
2. Connect GitHub and give the GitHub App access to this repository.
3. Open the endpoint and link it to this repository, the workflow **Deploy site** and the environment `github-pages`.

Do this before breaking anything. Commitopsy only uses deployments that happen after an endpoint is linked.

## Break it

1. Delete `site/health/index.html` on GitHub and commit to `main`.
2. The workflow deploys the site without it, and the address starts answering 404.
3. After two failed checks, an incident opens. It should show the deployment, its workflow run and the commit.

Restore the file to fix it. After two healthy checks, the incident closes.
