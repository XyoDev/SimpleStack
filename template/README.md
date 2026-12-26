# SimpleApp

A Go + TypeScript web app on [SimpleStack](https://github.com/XyoDev/SimpleStack).

```
backend/   Go API (Gin): cmd/server runs locally, cmd/lambda runs in AWS
frontend/  Vite + React + TypeScript SPA
infra/     CDK app: SimpleStack's stacks plus this app's tables
env/       Settings: prod.env (committed), local.env (yours, git-ignored)
```

In AWS: CloudFront serves the site from S3 and sends `/api/*` through a
Lambda@Edge token check to the Go Lambda. Sign-in uses Cognito managed login.
Data is in DynamoDB; locally it's SQLite.

## Requirements

- Node 22 and Go 1.26 (or Docker, which CDK uses to build without them)
- For deploys: an AWS account, the AWS CLI, and CDK bootstrapped in us-east-1
  (`npx cdk bootstrap aws://<account>/us-east-1` from `infra/`)

```sh
npm install && npm --prefix frontend install && npm --prefix infra install
```

## First deploy

Sign-in needs the Cognito user pool, so deploy before running locally.

1. Set `APP_NAME` in `env/prod.env`. It names the stacks, so don't change it
   after deploying.
2. Optional: set `DOMAIN_NAME` (its Route 53 hosted zone must exist in the
   account) and `GOOGLE_CLIENT_ID`. For Google, first store the OAuth client
   secret in Secrets Manager as `<app name, lowercase>/google-client-secret`.
3. `npm run deploy`. This creates the Base stack (Cognito) and prints its
   outputs.
4. Copy the printed values into `env/prod.env` and run `npm run deploy` again.
   This creates the App stack.
5. Without a custom domain, copy the printed `APP_URL` into `env/prod.env` and
   deploy once more, so Cognito accepts the site as a callback URL.
6. Optional, with a custom domain: set `AUTH_DOMAIN_NAME` (for example
   `auth.<DOMAIN_NAME>`) and deploy, to move sign-in off amazoncognito.com.
   Copy the new `COGNITO_DOMAIN` it prints into `env/prod.env` and deploy
   again. For Google, add `https://<AUTH_DOMAIN_NAME>/oauth2/idpresponse` as a
   redirect URI.

Commit `env/prod.env`: it holds IDs, not secrets.

### Deploying from GitHub

`.github/workflows/deploy.yml` runs CI, then deploys, when started from the
Actions tab. It needs a repository secret `PROD_DEPLOY_ROLE`: the ARN of an
IAM role that trusts GitHub's OIDC provider for this repository and can deploy
CDK stacks (assume the CDK bootstrap roles). Create a GitHub environment named
`Production` to add approval rules.

## Local development

```sh
cp env/local.env.example env/local.env   # fill in the Cognito values from env/prod.env
npm run dev
```

This starts the Go API on :8080 (SQLite in `backend/simpleapp.db`) and Vite
on http://localhost:5173, which proxies `/api` to it. `http://localhost:5173/`
is already an allowed Cognito callback URL.

## Checks

```sh
npm run lint     # ESLint + Prettier (frontend, infra), gofmt + go vet (backend)
npm run format   # fix formatting
npm test         # Go tests, then frontend tests
```

VS Code formats on save with the same Prettier version and config (install
the recommended extensions).

## Adding features

- **API routes:** add them in `backend/internal/api/router.go`. Return errors
  from handlers with `web.Handle` and `web.BadRequest(...)` etc.; get the user
  with `accounts.Current(c)`.
- **Data:** add a store next to `Users` in `backend/internal/store`, for both
  SQLite and DynamoDB. In `infra/bin/app.ts`, add the table with
  `this.addTable("ITEMS_TABLE", table)`, and read `ITEMS_TABLE` in
  `backend/internal/config`.
- **Public routes:** routes served without sign-in must also be public at the
  edge. Set `publicApiPaths` or `publicApiPrefixes` in `infra/bin/app.ts`.
- **Pages:** add routes in `frontend/src/main.tsx` and endpoints in
  `frontend/src/services/api.ts`.

## Updating SimpleStack

Change the tag in all three `package.json` files (`simplestack`), in the
workflows (`@vX.Y.Z`), and in Go
(`cd backend && go get github.com/XyoDev/SimpleStack/go@vX.Y.Z`). Then reinstall
and run `npx cdk diff` in `infra/` before deploying.
