# coo: monorepo design

coo is one repository that will host three independent services on a small shared base.

| Service | Purpose | Phase 1 |
| --- | --- | --- |
| `papers` | Store documents and read their details with AI | **Build it:** [papers/design.md](papers/design.md) |
| `tempo` | Manage tasks | Name reserved only |
| `keel` | Manage financial assets and track finances | Name reserved only |

**Phase 1 is `papers` and the shared base it needs, nothing else.** `tempo` and `keel` are listed only so that `papers` leaves room for them. Don't design or develop anything for them: no folders, code, stacks, tables, workflows, environments or roles. Leaving room means following the rules below, not adding options or abstractions for later.

## Rules

1. **Each service stands alone.** It has its own CloudFormation stack, DynamoDB tables, buckets, API, UI and CloudFront address. Deploying or deleting one never affects another.
2. **No service reads another's tables or buckets.** If one ever needs another's data, it calls that service's API.
3. **Share only what must be shared.** Today that is sign-in. Keep all other code inside `papers/`; don't create a shared library.
4. **No fixed monthly fees**, in any service or in the shared base.

## Layout

```
coo/
├── doc/                  architecture.md  papers/design.md
├── common/               template.yaml  samconfig.toml  github-oidc.yaml
├── papers/               api/  extract/  web/  iac/  tests/
└── .github/workflows/    deploy-common.yml  deploy-papers-backend.yml  deploy-papers-frontend.yml
```

## Stacks

| Stack | Contains |
| --- | --- |
| `coo-common` | The Cognito user pool and its hosted sign-in pages |
| `papers-app` | Everything else for `papers`, including its own Cognito app client |
| `coo-common-github-oidc`, `papers-github-oidc` | The deploy role for each of the two stacks above. Deployed by hand |

**Why sign-in is separate from the start.** Later services can then use the same accounts and authenticator apps. Moving it out of `papers` later would mean a new user pool, new accounts and new user IDs on all stored data. Each service has its own app client and its API accepts only that client's tokens, so a token from one service doesn't work in another.

**How services find it.** `coo-common` writes the user pool ID and sign-in domain to SSM Parameter Store as `/coo/common/user-pool-id` and `/coo/common/cognito-domain` (standard parameters, free). Service templates read them as `AWS::SSM::Parameter::Value<String>` parameters. Don't use CloudFormation exports, which tie the stacks together.

**Protect the pool.** Replacing it would lose every account and change the user IDs that all data is stored under. Turn on deletion protection and set `DeletionPolicy` and `UpdateReplacePolicy` to `Retain`.

**Names.** AWS names start with `papers-` or `coo-common-`. Never use a bare `coo-` prefix: organizer already uses it (`coo-files-<account id>`).

## CI/CD

- `papers` has its own backend and frontend workflows, which run only when `papers/` changes. `deploy-common.yml` runs when `common/**` changes, and follows the same steps as a backend workflow, without tests or `AppUrl`.
- There are two GitHub Environments, `common-prod` and `papers-prod`. Only `main` can deploy to them.
- Each has its own deploy role, limited to its own name prefix. `common/github-oidc.yaml` takes the name as a parameter and is deployed once for each.
- The `papers` role may manage app clients in the shared user pool, but not change or delete the pool, and may read `/coo/common/*`.
- When a change needs both `common` and `papers`, push `common` first and wait for it to finish. The workflows don't wait for each other.

## First setup, by the administrator

1. Deploy the `common` deploy role by hand, then the `coo-common` stack.
2. Set up `papers` as [its design](papers/design.md) describes.
