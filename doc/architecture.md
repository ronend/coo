# coo: monorepo design

coo is one repository that will host three independent services, one UI that uses them all, and a small shared base. The services are APIs only.

| Part | Purpose | Phase 1 |
| --- | --- | --- |
| `papers` | API: store documents and read their details with AI | **Build it:** [papers/design.md](papers/design.md) |
| `tempo` | API: manage tasks | Name reserved only |
| `keel` | API: manage financial assets and track finances | Name reserved only |
| `web` | The UI for all services | **Build it:** [web/design.md](web/design.md), with `papers` screens only |
| `common` | Sign-in, shared by all of them | **Build it:** described here |

**Phase 1 is `papers`, `web` and `common`, nothing else.** `tempo` and `keel` are listed only so that the rest leaves room for them. Don't design or develop anything for them: no folders, code, screens, stacks, tables, workflows, environments or roles. Leaving room means following the rules below, not adding options or abstractions for later.

```
             ┌── static UI (web)
Browser ── CloudFront
   │         └── /api/papers/* ── papers API ── its own table and bucket
   │
   └── sign-in ── Cognito (common)
```

`common` has no API of its own. The UI uses it by signing in through Cognito.

## Rules

1. **Each service stands alone.** It has its own CloudFormation stack, DynamoDB tables, buckets and API. Deploying or deleting one never affects another.
2. **Services have no UI, and the UI has no backend.** Everything the UI does goes through a service's API or Cognito sign-in.
3. **No service reads another's tables or buckets.** If one ever needs another's data, it calls that service's API.
4. **Share only what must be shared.** Today that is sign-in. Don't create a shared code library.
5. **No fixed monthly fees**, in any part.

## Layout

```
coo/
├── doc/                  architecture.md  papers/design.md  web/design.md
├── common/               template.yaml  samconfig.toml  github-oidc.yaml
├── papers/               api/  extract/  iac/  tests/
├── web/                  src/  iac/
└── .github/workflows/    deploy-common.yml  deploy-papers.yml  deploy-web.yml
```

## Stacks

| Stack | Contains |
| --- | --- |
| `coo-common` | The Cognito user pool, its hosted sign-in pages and the UI's app client |
| `papers-app` | The papers API, extraction, table and files bucket |
| `coo-web` | The web bucket and CloudFront |
| `coo-github-oidc` | The GitHub OIDC provider and one deploy role for each stack above. Deployed by hand |

**Accounts.** Self sign-up is off (`AllowAdminCreateUserOnly: true`). Authenticator-app MFA is required, except on a device the user chose to trust, for 30 days. Passwords have 12 characters or more. Cognito is free up to 10,000 monthly users.

**One sign-in for all services.** The UI has one app client, and every service's API accepts its tokens. So one sign-in covers everything, and a stolen token would work on every service until it expires, within an hour. Each API still returns only the signed-in user's own data.

**How stacks find each other.** Each stack writes what others need to SSM Parameter Store (standard parameters, free). Templates read them as `AWS::SSM::Parameter::Value<String>` parameters. Don't use CloudFormation exports, which tie the stacks together.

| Parameter | Written by | Read by |
| --- | --- | --- |
| `/coo/common/user-pool-id`, `/coo/common/web-client-id` | `coo-common` | `papers-app` |
| `/coo/common/cognito-domain` | `coo-common` | `coo-web` |
| `/coo/papers/api-domain`, `/coo/papers/files-domain` | `papers-app` | `coo-web` |

**Protect the pool.** Replacing it would lose every account and change the user IDs that all data is stored under. Turn on deletion protection and set `DeletionPolicy` and `UpdateReplacePolicy` to `Retain`.

**Names.** AWS names start with `papers-`, `coo-common-` or `coo-web-`. Deploy roles are named `coo-deploy-*`.

## CI/CD

There are three workflows, one per stack, modeled on the working ones in [`ronend/organizer`](https://github.com/ronend/organizer/tree/main/.github/workflows). Also start from organizer's `iac/samconfig.toml`, and set `s3_prefix` to the stack name; each deploy role can use only that folder in SAM's deployment bucket.

| Workflow | Runs on a push to `main` that changes | GitHub Environment |
| --- | --- | --- |
| `deploy-common.yml` | `common/**` | `common-prod` |
| `deploy-papers.yml` | `papers/**` | `papers-prod` |
| `deploy-web.yml` | `web/**` | `web-prod` |

`papers` and `web` describe their own steps. `deploy-common.yml` signs in to AWS and runs `sam deploy --no-confirm-changeset --no-fail-on-empty-changeset --parameter-overrides AppUrl=${{ vars.APP_URL }}` in `common/`.

**Shared rules**

- Every workflow can also be started by hand (`workflow_dispatch`) and signs in to AWS with OIDC (`id-token: write`, `contents: read`). There are no stored AWS keys and no staging copy.
- Only `main` can deploy to an environment. The AWS roles trust the environment, not a branch, so this rule is what keeps other branches out.
- Each environment has the variable `AWS_DEPLOY_ROLE_ARN`. `APP_URL`, the CloudFront address, is a repository variable, since both `common` and `papers` need it. These are variables, not secrets.
- `common/github-oidc.yaml` creates one deploy role per stack. Each is limited to its own stack and name prefix wherever AWS allows it, and can only update a stack that was first deployed by hand. When a workflow needs a new permission, add it there and deploy that stack again by hand.
- GitHub identifies this repository to AWS with ID numbers: `repo:ronend@2045898/coo@1509660681:environment:<name>`. Organizer's older format, without the numbers, is refused.
- Only the `common` role can change the user pool or its app client.
- The workflows don't wait for each other. When a change needs more than one part, push in the order `common`, `papers`, `web`, and let each finish.

**Undoing a release.** CloudFormation rolls back a failed stack update by itself. To undo a release that deployed but is bad, revert the commit and push.

## First setup, by the administrator

The CloudFront address exists only after `web` is deployed, but sign-in and file uploads need it. So `common` and `papers` are deployed twice.

1. Deploy `common/github-oidc.yaml` by hand, once, as the stack `coo-github-oidc`. The command is at the top of the file. coo has its own AWS account, separate from organizer's.
2. Deploy locally with `sam deploy`, in this order: `coo-common` and `papers-app` with `AppUrl` empty (after `sam build --use-container` for `papers`), then `coo-web`. For `papers`, also pass `AlertEmail`, the address for the budget alert; later deploys keep it, so it never goes in the repository. SAM creates its own deployment bucket (`resolve_s3 = true`). Do this before pushing the workflows, which can only update existing stacks.
3. In GitHub, create the three environments, allow only `main` to deploy to each, and set their variables. Set the repository variable `APP_URL` to the CloudFront address.
4. Run the three workflows by hand, in the order `common`, `papers`, `web`. Sign-in and uploads work after this.

## Build order

1. `common`, `papers` step 1 and `web` step 1: sign in and list files.
2. `web` step 2: the papers screens.
3. `papers` step 2: AI reading. It also adds "Try again" and the note about pages not read to the screens.
