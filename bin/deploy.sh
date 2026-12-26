#!/usr/bin/env bash
# simplestack-deploy: deploys every stack with CDK. Run from the repo root
# (`npm run deploy` does). Synth builds both apps and CDK pushes them to S3:
#
#   Lambda function zip            -> CDK asset bucket (simplestack/cdk go-build.ts)
#   frontend (vite build) + config -> site bucket behind CloudFront, then invalidated
#
# Settings (APP_NAME, Cognito IDs, Google client ID, domain, app URL) come
# from env/prod.env, so there are no parameters. Used by the reusable
# app-deploy.yml workflow; also runnable locally with AWS credentials (CDK
# bootstrapped in us-east-1; Go + Node, or Docker).
#
# First-time setup: deploy -> copy the Base outputs into env/prod.env ->
# deploy. Without DOMAIN_NAME, also copy AppUrl into APP_URL and deploy once
# more. This script prints which values are missing or stale after each run.
#
# Env: VERSION (default: git short SHA), ENV_NAME (default: prod).
set -euo pipefail

ROOT="$PWD"
ENV_NAME="${ENV_NAME:-prod}"
ENV_FILE="$ROOT/env/$ENV_NAME.env"
[[ -f "$ENV_FILE" ]] || { echo "deploy: $ENV_FILE not found (run from the repo root)" >&2; exit 1; }
[[ -d "$ROOT/infra" ]] || { echo "deploy: infra/ not found (run from the repo root)" >&2; exit 1; }

export VERSION="${VERSION:-$(git -C "$ROOT" rev-parse --short HEAD)}"
export AWS_REGION="${AWS_REGION:-us-east-1}"

setting() { # KEY -> value from the env file
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n1 | tr -d '\r' | sed 's/^"\(.*\)"$/\1/'
}

APP_NAME="$(setting APP_NAME)"
[[ -n "$APP_NAME" ]] || { echo "deploy: set APP_NAME in $ENV_FILE" >&2; exit 1; }

output() { # stack key -> value, or empty
  local v
  v="$(aws cloudformation describe-stacks --stack-name "$1" \
        --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue" --output text 2>/dev/null || true)"
  [[ "$v" == "None" ]] && v=""
  echo "$v"
}

app_url() { # APP_URL, defaulting to https://<DOMAIN_NAME>/ like createSimpleApp
  local url domain
  url="$(setting APP_URL)"
  domain="$(setting DOMAIN_NAME)"
  [[ -z "$url" && -n "$domain" ]] && url="https://${domain}/"
  echo "$url"
}

echo "==> build backend + frontend, deploy ${APP_NAME} stacks (${VERSION})"
(cd "$ROOT/infra" && npx cdk deploy --all --require-approval never -c "env=$ENV_NAME")

# Compare the env file with what's deployed.
stale=0
check() { # KEY stack output
  local want have
  want="$(output "$2" "$3")"
  if [[ "$1" == APP_URL ]]; then have="$(app_url)"; else have="$(setting "$1")"; fi
  [[ -z "$want" || "${have%/}" == "${want%/}" ]] && return 0
  stale=1
  echo "::warning::env/$ENV_NAME.env: set $1=$want (was '${have}')"
}
check COGNITO_USER_POOL_ID "$APP_NAME-Base" UserPoolId
check COGNITO_CLIENT_ID    "$APP_NAME-Base" UserPoolClientId
check COGNITO_DOMAIN       "$APP_NAME-Base" CognitoDomain
check APP_URL              "$APP_NAME-App"  AppUrl

if (( stale )); then
  echo "==> update env/$ENV_NAME.env with the values above, commit, and deploy again"
else
  echo "==> done: ${VERSION} live at $(app_url)"
fi
