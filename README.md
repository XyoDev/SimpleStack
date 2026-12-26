# SimpleStack

Shared infrastructure, build, deploy and editor setup for web apps with a
**Go** backend and a **TypeScript** (Vite + React) frontend on AWS.

Every app built on it has the same shape:

```
<domain>  ->  CloudFront  ->  /*      S3 site bucket (Vite build + /config.json)
                          ->  /api/*  Lambda@Edge (Cognito JWT check)  ->  Go Lambda (Gin)
Sign-in: Cognito managed login (email/password, optional Google)
Data:    DynamoDB in AWS, SQLite locally
```

You can use it two ways:

- **Import it.** Depend on the npm package, the Go module, and the reusable
  GitHub workflows, all pinned to a release tag. Fixes reach every app when it
  updates the tag.
- **Start from the template.** `template/` is a complete minimal app (sign-up,
  sign-in, `/api/me`) built on the imported pieces. `scripts/create.mjs`
  copies it into a new project.

## What's in it

| Path                                          | What                                                                                                   | Used as                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `prettier/config.json`                        | Prettier config: tabs, width 80, double quotes                                                         | `"simplestack/prettier"` in `.prettierrc.json`         |
| `eslint/react.mjs`                            | ESLint flat config for Vite + React + TS                                                               | `import react from "simplestack/eslint/react"`         |
| `eslint/node.mjs`                             | ESLint flat config for Node TS (CDK)                                                                   | `import node from "simplestack/eslint/node"`           |
| `tsconfig/*.json`                             | Base tsconfigs for the frontend and the CDK app                                                        | `"extends": "simplestack/tsconfig/react.json"`         |
| `vite/`                                       | Vite plugin serving `/config.json` from `env/local.env` in `vite dev`                                  | `import { localConfig } from "simplestack/vite"`       |
| `cdk/`                                        | CDK library: `BaseStack` (Cognito), `AppStack` (Lambda, CloudFront, site), `createSimpleApp`, builders | `import { ... } from "simplestack/cdk"`                |
| `edge/`                                       | Lambda@Edge JWT authorizer and CloudFront site function, with tests                                    | bundled by `AppStack`                                  |
| `bin/`                                        | `simplestack-dev`, `simplestack-lint-go`, `simplestack-deploy`                                         | npm scripts in the app's root `package.json`           |
| `go/`                                         | Go module: `auth`, `config`, `web`, `accounts`, `lambdarun`, `serverrun`, `version`                    | `import "github.com/XyoDev/SimpleStack/go/..."`        |
| `.github/workflows/`                          | Reusable `app-ci.yml` and `app-deploy.yml`; `ci.yml` tests this repo                                   | `uses: XyoDev/SimpleStack/.github/workflows/...@<tag>` |
| `.editorconfig`, `.vscode/`, `.gitattributes` | Editor defaults (tabs, LF, format on save)                                                             | copied (these can't be imported)                       |
| `template/`                                   | Starter app on all of the above                                                                        | `node scripts/create.mjs`                              |

### Go packages

- `auth`: verifies Cognito and Google ID tokens (RS256 via JWKS, issuer,
  audience, `email_verified`).
- `config`: `Base` settings every app shares (port, API prefix, Cognito,
  CORS, store), `LoadEnvFile` for dotenv files.
- `web`: Gin engine with logging, CORS and a JSON 404; `Handle` for handlers
  that return errors; client-safe `web.Error` responses; `Health`;
  `RequireUser` middleware, generic over the app's user type.
- `accounts`: sign-up, login and `GET /me`, with SQLite and DynamoDB user
  stores that pass the same contract tests.
- `lambdarun`: serves the engine on Lambda (`Start`, or `StartDurable` for a
  durable function).
- `serverrun`: serves the engine locally with graceful shutdown.
- `version`: build version, stamped by the CDK build.

### CDK library

`createSimpleApp({ rootDir })` reads `env/prod.env` and defines two stacks,
`<APP_NAME>-Base` (Cognito user pool, optional Google IdP, managed login, web
client) and `<APP_NAME>-App` (Go Lambda on a Function URL, Lambda@Edge auth,
S3 site, CloudFront, optional custom domain with certificate and DNS). The Go
backend and Vite frontend are built during synth with local toolchains, or in
Docker when they're missing.

Apps add their own resources by subclassing:

```ts
class MyAppStack extends AppStack {
	constructor(scope: Construct, id: string, props: AppStackProps) {
		super(scope, id, props);
		this.addTable("ITEMS_TABLE", new dynamodb.TableV2(this, "Items", { ... }));
	}
}

createSimpleApp({
	rootDir: path.join(__dirname, "..", ".."),
	createAppStack: (scope, id, props) => new MyAppStack(scope, id, props),
	appProps: () => ({
		publicApiPrefixes: ["/api/public/"], // routes served without a token
		api: { memorySize: 512, durable: true, environment: { FEATURE: "on" } },
		site: { frameSources: ["https://player.vimeo.com"], config: { featureFlag: true } },
	}),
});
```

## Using it in an app

### New app

```sh
git clone https://github.com/XyoDev/SimpleStack.git
cd SimpleStack
node scripts/create.mjs ../MyApp --name MyApp --module github.com/<you>/myapp --ref v0.1.0
```

Then follow the new project's README.

### Existing app

Depend on a release in each package that uses it (the root, `frontend/`, `infra/`):

```json
"simplestack": "github:XyoDev/SimpleStack#v0.1.0"
```

```sh
cd backend && go get github.com/XyoDev/SimpleStack/go@v0.1.0
```

`template/` shows every file wired up. A typical move:

1. Replace `.prettierrc.json` with `"simplestack/prettier"`, and the ESLint
   configs and tsconfigs with the presets.
2. Replace `vite.config.ts`'s `/config.json` middleware with `localConfig()`.
3. Replace `infra/lib/*` and `infra/edge/*` with `simplestack/cdk`: keep only
   the app's tables, buckets and routes in an `AppStack` subclass. Add
   `APP_NAME` to `env/prod.env`, set to the current stack-name prefix, so
   stack names stay the same.
4. In Go, use `config.Base`, `web`, `accounts`, `lambdarun` and `serverrun`
   in place of their copies under `internal/`.
5. Point `scripts` at the `simplestack-*` bins, and the workflows at the
   reusable ones.

Check `cdk diff` before deploying: it should show only resources you meant
to change.

## Releases

The npm package and the workflows are versioned by tags like `v0.1.0`. The Go
module lives in `go/`, so Go needs its own tag, `go/v0.1.0`. Tag both for
every release:

```sh
git tag v0.1.0 && git tag go/v0.1.0 && git push origin v0.1.0 go/v0.1.0
```

Update `version` in `package.json` first; `create.mjs` defaults to it.

## Working on SimpleStack

Requirements: Node 22, Go 1.26, and Docker only to build without local
toolchains.

```sh
npm ci
npm run lint        # ESLint, Prettier, gofmt + go vet
npm run typecheck   # CDK library
npm test            # edge functions, CDK library (synth without AWS), Go module
```

The template builds against this checkout: its Go module uses a `replace` to
`../../go`, and its npm packages depend on `file:` paths (`.npmrc` sets
`install-links`, so the package is copied, not symlinked). After changing the
library, refresh the template's copies (a plain `npm install` keeps the old
copy):

```sh
npm run template:install
```

CI (`.github/workflows/ci.yml`) checks both the library and the template.
