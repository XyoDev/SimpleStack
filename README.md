# SimpleStack

Shared infrastructure, build, deploy and editor setup for web apps with a
**Go** backend and a **TypeScript** (Vite + React) frontend on AWS.

```
CloudFront  /*      -> S3 site (Vite build + /config.json)
            /api/*  -> Lambda@Edge (Cognito token check) -> Go Lambda (Gin)
Sign-in: Cognito managed login (email/password, optional Google)
Data:    DynamoDB in AWS, SQLite locally
```

Import it, pinned to a release tag, or start a new app from `template/`.

| Path                                          | What                                                                                | Used as                                                |
| --------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `cdk/`                                        | CDK library: `createSimpleApp`, `BaseStack` (Cognito), `AppStack` (everything else) | `import { ... } from "simplestack/cdk"`                |
| `edge/`                                       | Lambda@Edge token check and CloudFront site function                                | bundled by `AppStack`                                  |
| `go/`                                         | Go module: `auth`, `accounts`, `config`, `web`, `lambdarun`, `serverrun`, `version` | `import "github.com/XyoDev/SimpleStack/go/..."`        |
| `bin/`                                        | `simplestack-dev`, `simplestack-lint-go`, `simplestack-deploy`                      | npm scripts                                            |
| `vite/`                                       | Serves `/config.json` from `env/local.env` in `vite dev`                            | `import { localConfig } from "simplestack/vite"`       |
| `eslint/`                                     | ESLint presets                                                                      | `simplestack/eslint/react`, `simplestack/eslint/node`  |
| `prettier/`                                   | Prettier config                                                                     | `"simplestack/prettier"` in `.prettierrc.json`         |
| `tsconfig/`                                   | Base tsconfigs                                                                      | `"extends": "simplestack/tsconfig/react.json"`         |
| `.github/workflows/`                          | Reusable `app-ci.yml` and `app-deploy.yml`                                          | `uses: XyoDev/SimpleStack/.github/workflows/...@<tag>` |
| `.editorconfig`, `.vscode/`, `.gitattributes` | Editor defaults                                                                     | copied                                                 |
| `template/`                                   | Minimal app using all of the above                                                  | `node scripts/create.mjs`                              |

## New app

```sh
git clone https://github.com/XyoDev/SimpleStack.git
cd SimpleStack
node scripts/create.mjs ../MyApp --name MyApp --module github.com/<you>/myapp --ref v0.1.0
```

Then follow the new project's README.

## Existing app

Depend on a release in the root, `frontend/` and `infra/` packages, and in Go:

```json
"simplestack": "github:XyoDev/SimpleStack#v0.1.0"
```

```sh
cd backend && go get github.com/XyoDev/SimpleStack/go@v0.1.0
```

Then replace the app's own copies, using `template/` as the example. Set
`APP_NAME` in `env/prod.env` to the current stack-name prefix so stack names
don't change, and check `cdk diff` before deploying.

## CDK

`createSimpleApp({ rootDir })` reads `env/prod.env` and defines
`<APP_NAME>-Base` and `<APP_NAME>-App`. Subclass to add resources:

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
		api: { memorySize: 512, environment: { FEATURE: "on" } },
		site: { frameSources: ["https://player.vimeo.com"] },
	}),
});
```

## Working on SimpleStack

Needs Node 22 and Go 1.26.

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run template:install   # after changing the library: refresh template/'s copy
```

## Releases

Update `version` in `package.json`, then tag twice, as the Go module needs its
own tag:

```sh
git tag v0.1.0 && git tag go/v0.1.0 && git push origin v0.1.0 go/v0.1.0
```
