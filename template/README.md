# SimpleApp

A Go + TypeScript web app on [SimpleStack](https://github.com/XyoDev/SimpleStack).

```
backend/   Go API (Gin): cmd/server runs locally, cmd/lambda runs in AWS
frontend/  Vite + React + TypeScript
infra/     CDK app: SimpleStack's stacks plus this app's tables
env/       Settings: prod.env (committed, no secrets), local.env (yours)
```

## Setup

Needs Node 22 and Go 1.26. To deploy, also the AWS CLI and an account with CDK
bootstrapped (`npx cdk bootstrap aws://<account>/us-east-1` in `infra/`).

```sh
npm install && npm --prefix frontend install && npm --prefix infra install
```

## First deploy

Do this before running locally: sign-in needs the Cognito user pool.

1. Set `APP_NAME` in `env/prod.env`. Don't change it after deploying.
2. Optional: set `DOMAIN_NAME` (its Route 53 zone must exist) and
   `GOOGLE_CLIENT_ID` (first store the client secret in Secrets Manager as
   `<app name, lowercase>/google-client-secret`).
3. Run `npm run deploy` to create the Base stack (Cognito).
4. Copy the printed values into `env/prod.env` and deploy again to create the
   App stack.
5. Without a domain, copy the printed `APP_URL` into `env/prod.env` and deploy
   once more.
6. Optional, with a domain: set `AUTH_DOMAIN_NAME` (e.g. `auth.<DOMAIN_NAME>`)
   and deploy, then copy the new `COGNITO_DOMAIN` and deploy again.

For Google, add the redirect URI `https://<COGNITO_DOMAIN host>/oauth2/idpresponse`
in Google Cloud.

**From GitHub:** Actions → Deploy → Run workflow. The `PROD_DEPLOY_ROLE` secret
is the ARN of an IAM role that trusts this repository through GitHub OIDC and
can assume the CDK bootstrap roles.

## Local development

```sh
cp env/local.env.example env/local.env   # fill in the Cognito values
npm run dev                              # http://localhost:5173
```

Data is kept in `backend/simpleapp.db` (SQLite).

```sh
npm run lint
npm run format
npm test
```

## Adding features

- **API routes:** `backend/internal/api/router.go`. Routes without sign-in must
  also be public at the edge: `publicApiPaths` or `publicApiPrefixes` in
  `infra/bin/app.ts`.
- **Data:** add a store in `backend/internal/store`, for both SQLite and
  DynamoDB. Add the table in `infra/bin/app.ts` with
  `this.addTable("ITEMS_TABLE", table)`, and read `ITEMS_TABLE` in
  `backend/internal/config`.
- **Pages:** `frontend/src/main.tsx`, and `frontend/src/services/api.ts` for
  endpoints.

## Updating SimpleStack

Change the tag in all three `package.json` files, the workflows and
`backend/go.mod`, reinstall, and run `npx cdk diff` in `infra/` before deploying.
