# ReviewRelay

ReviewRelay coordinates OpenCode analysis and native PR-Agent synthesis. Run it locally to get private reports, or use the supplied reusable workflow or composite action for GitHub publication.

## Review a pull request locally

Run the command from a checkout whose `origin` matches the GitHub.com repository in the PR URL. Use Linux x64 with Node.js 24+, Git, GitHub CLI, Python 3 with TOML support, Docker with a reachable daemon, curl, tar and util-linux `flock`. The first run provisions the pinned image and verifies the OpenCode archive checksum. Configure `GH_TOKEN` in your shell through your usual secret store. Give it read access to the base repository's contents and pull requests. Provide the configured model credentials separately, such as `OPENCODE_GO_API_KEY` for both bundled primary profiles.

```sh
# From the pull request's repository checkout.
git fetch origin main pull/42/head
node /path/to/review-relay/bin/review-relay.mjs review \
  --pr https://github.com/OWNER/REPOSITORY/pull/42
```

When installed as a local executable, use `review-relay review` in place of the Node command. Fetch the actual target branch for the PR if it differs from `main`. Both frozen commits and their common history must be present locally. The command reports a missing commit or merge base before inference and leaves fetching to you.

The default stream reads `.reviewrelay.json` from the PR's frozen base. Specify `--config-path .reviewrelay.localization.json` for another trusted stream. Add `--overrides-file /path/to/overrides.json` to apply an explicit JSON object after the base settings. To reproduce a hosted stream, match its trusted configuration, overrides, native profiles, models and reasoning settings. Supply native invocation variables through `REVIEW_PROVIDER_ENV` using the structure [documented below](#credentials-and-provider-env). Fallback is off by default. Enable it with `manualFallback` and configure `OPENROUTER_API_KEY` or the applicable fallback credentials. Before inference the CLI shows the stream, selected model settings, fallback status and whether it will resume.

The local scope covers the complete filtered PR, even if a review already exists on GitHub. The JSON records the native scope with its frozen base SHA, separately from the Git merge base and filtered diff checksum. A scope with no diff exits successfully without invoking either model. GitHub requests are read-only. PR-Agent receives the GitHub token and renders its Markdown in dry-run mode. OpenCode receives the snapshot and its model configuration. Local review uses no GitHub Actions or Blacksmith capacity.

The command prints the Markdown and JSON paths after rechecking the current base and head. Reports and OpenCode sessions stay under `${XDG_CACHE_HOME:-$HOME/.cache}/reviewrelay/local` with private permissions. They may contain source and conversation excerpts. A changed PR can cause a nonzero exit after reports are written. The diagnostic gives the paths and the frozen revision they describe.

A completed analysis is saved before synthesis. Retry the same command after a synthesis failure to reuse it on the same head. On a compatible descendant, `analysisResumeMode: "delta"` imports the earlier session and analyzes the intervening changes while PR-Agent uses the complete scope. Choose `"full"` to reexamine the entire scope with the imported session. Concurrent commands for an identical analysis share one OpenCode result and write separate reports. Missing or incompatible checkpoints start complete analysis. A corrupt selected checkpoint stops the command and identifies the private cache entry. After inspecting that entry, use a clean `XDG_CACHE_HOME` to retry without it.

See the [local stream example](examples/local-review.md) for a separate configuration path and overrides.

**Version 1.5.0:** recover completed unpublished OpenCode analysis on the same commit or a compatible descendant. See [qualification](docs/qualification.md#version-150) for executed checks and their boundaries.

## Agent skill

Copy [skills/review-relay](skills/review-relay/SKILL.md) into your agent's project skill directory, for example `.agents/skills/review-relay/` when supported. Reload skills or start a new session as required by your agent, then invoke `review-relay` to configure and operate the project's GitHub Actions integration. The skill covers adoption, native configuration, review commands, recovery and upgrades using the selected ReviewRelay version's documentation.

## Adopt the complete workflow

Copy [the caller workflow](examples/workflow.yml) and replace `REVIEWRELAY_SHA` with the reviewed ReviewRelay commit. Configure `OPENCODE_GO_API_KEY` and `OPENROUTER_API_KEY` as Actions secrets. Model and reasoning effort are repository variables (see [Select the model and effort](#select-the-model-and-effort)); the consumer workflow only maps credential secrets into `provider-env` and contains no model or effort JSON.

The caller needs `contents: read`, `actions: read`, `checks: write`, and `pull-requests: write`; the supplied workflow narrows permissions for each job. Enable access to this public action and reusable workflow in the consumer's Actions policy.

The workflow accepts standalone `/review` and `/improve` comments from users with current write, maintain, or admin permission, and manual dispatch with a `pull_request` input from the default branch. Automatic review is off by default. Pull requests must be open, internal to the consumer repository, and target its default branch or an explicitly configured target. They must be ready by default; the orchestration settings below can explicitly permit manual draft reviews. Fork review is outside v1.

The workflow calls `$/action`, so its action and engine resolve to the same commit as the reusable workflow. Consumers declare one version. GitHub.com and Linux x64 runners with Node.js 24+, Python 3.11+, Git, Docker, curl, and tar are required. GitHub Enterprise Server is outside v1. The supplied workflow prepares Node.js; the action delivers its scripts and checksum/digest-pinned runtimes.

## Configure orchestration

`.reviewrelay.json` is optional. A custom `config-path` must exist at the trusted base revision. All fields below are optional; unknown fields and invalid types fail before inference.

| Field                    | Default                   | Meaning                                                                                                                                               |
| ------------------------ | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `analysisResumeMode`     | `delta`                   | Per-stream OpenCode work on a descendant: focus on the checkpoint delta or reexamine the publication scope with `full`.                               |
| `reviewId`               | `null`                    | Stable named stream identifier; null preserves the historical stream.                                                                                 |
| `prAgentConfigPath`      | `.pr_agent.toml`          | Trusted native repository TOML replacing the root layer.                                                                                              |
| `schemaVersion`          | `1`                       | Configuration contract version.                                                                                                                       |
| `includeAnalysisReport`  | `true`                    | Append the verified final OpenCode report, collapsed by default.                                                                                      |
| `includePipelineDetails` | `true`                    | Append OpenCode measurements and elapsed pipeline time; native PR-Agent statistics keep their own native control.                                     |
| `autoReview`             | `false`                   | Review opened, reopened, ready, and synchronized eligible PRs.                                                                                        |
| `manualFallback`         | `false`                   | Permit the fallback route only on authorized manual requests after a classified provider failure.                                                     |
| `manualDraftReview`      | `false`                   | Permit draft PRs for authorized `/review`, `/improve` and manual dispatch. Automatic requests still reject drafts.                                    |
| `baseBranches`           | Repository default branch | Nonempty list of permitted target branch names.                                                                                                       |
| `excludeGlobs`           | `[]`                      | Repository-relative Git globs excluded from the primary diff. `!` rules keep matches regardless of order. Excluded source remains supporting context. |
| `retentionDays`          | `0`                       | Artifact retention; zero uses the consumer repository policy. GitHub enforces its retention bounds.                                                   |
| `instructionSources`     | `[]`                      | Repository-relative files or globs to supply as trusted instructions. Each configured source must match a regular tracked file.                       |
| `reviewMission`          | `''`                      | What merits a finding, replacing the generic search instruction in both engines; trusted file only.                                                   |

### Review mission

A named stream can specialize what counts as a finding through `reviewMission`, a short string in its trusted orchestration file. When set, it replaces the generic instruction that asks OpenCode to find defects in the diff and the generic selection clause in PR-Agent guidance. The diff framing, evidence verification, untrusted-data protection, report format and the prohibition on claiming test execution are kept unchanged. Both engines receive the same mission; neither receives two competing selection rules. Without a mission, both prompts are byte-identical to the default behavior.

`reviewMission` must be a string of at most 2000 characters without control characters other than newline. It may only come from the file at the frozen base: supplying it through the caller's `overrides` fails before inference, so the mission stays versioned with the documents it cites. A non-empty mission is part of the configuration fingerprint; changing it invalidates a previously archived analysis and requires a new request. An empty mission is treated as absent, including in that fingerprint.

Example specialized file:

```json
{
    "schemaVersion": 1,
    "reviewId": "vision",
    "reviewMission": "Report only deviations from STRATEGY.md with the required citation. Exclude ordinary code defects.",
    "includeAnalysisReport": false,
    "instructionSources": ["STRATEGY.md", "vision-mission.md"]
}
```

`includeAnalysisReport: false` keeps the raw OpenCode report out of the published review; the mission does not guarantee the annex's content if the report is re-enabled. See [the design record](docs/brainstorming/2026-11-30-review-mission-scoping.md) for the accepted contract and alternatives.

Orchestration precedence is defaults, then the file at the frozen base, then the caller's `overrides` JSON object. Source selection is explicit: for example, `"instructionSources": ["CLAUDE.md", "policy/**/*.md"]`. Shared sources are supplied through native instruction/context settings without duplicate text injection; native engine-specific sources retain their own scope. No instruction filename or per-project skill inventory is required. Standard native discovery remains available; ReviewRelay does not assume automatic `CLAUDE.md` discovery in the pinned OpenCode runtime. Native OpenCode instruction globs also select trusted base files, including protection against new head files matching those globs.

For manual reviews of a stacked draft PR, enable `manualDraftReview` and list its permitted target branches in `baseBranches`, for example `{"manualDraftReview": true, "baseBranches": ["main", "stack/profile"]}`. This does not enable automatic reviews or infer allowed bases from the PR. Rights, repository identity and frozen revisions are checked again before generation and publication. New settings must be introduced together with a ReviewRelay version that supports them; older versions reject unknown settings.

## Independent review streams

For multiple reviews on one PR, give each additional stream a stable `reviewId` in its trusted orchestration file. Reuse that ID across PRs; omitting it preserves the historical default stream. IDs use lowercase letters and digits with single separating hyphens, up to 64 characters. Different streams have independent native review history, checks, concurrency, artifacts and session continuation.

Named streams display their `reviewId` in both the review body and its reference comment, while retaining the hidden identities used for native incremental review.

Select a separate repository TOML with `prAgentConfigPath` (default `.pr_agent.toml`). This replaces the repository root layer while preserving native host defaults, environment overrides and applicable per-directory settings. A custom file must exist at the frozen base. For an example, adapt [the localization configuration](examples/reviewrelay.localization.json) and provide its trusted instructions and TOML.

[The matrix caller](examples/multi-stream.yml) runs a complete workflow per stream in one run with `fail-fast: false`. Route automatic events and manual commands in the caller; a matrix's single output does not collect all publication URLs. Custom composed callers must pass each stream's own opaque request and artifact IDs, and use its authorization output `concurrency-group` for job concurrency. Generation and publication remain separate permission boundaries. Each caller must satisfy the [workflow trust boundary](#workflow-trust-boundary).

All participating callers must use the lane-capable version. Opaque requests use format 2, manifests use format 4, and configuration uses schema 1. Incompatible old artifacts are rejected or cause the documented fresh-context fallback during history discovery. Existing unscoped native review references remain recognized. Completed analysis can be reused even when another stream leaves the producer run globally failed.

## Caller-specific comment commands

The reusable workflow and action accept `review-commands` and `improve-commands` as JSON arrays of literal comment commands. Each list starts that caller's own review or suggestion lifecycle with its selected configuration and `reviewId`.

```yaml
with:
    config-path: .reviewrelay.localization.json
    review-commands: '["/review-localization", "/review-fr"]'
    improve-commands: '["/improve-localization"]'
```

Omitting both inputs preserves `/review` and `/improve`. Setting either input replaces the complete comment-command policy: an omitted or empty list disables that operation's comment commands. `[]` is an explicit empty list; an empty input means omitted. Automatic events and manual dispatch remain independent of these lists.

Names must match `/[A-Za-z0-9][A-Za-z0-9_-]*` as a complete command. Matching is case-sensitive and permits trailing whitespace, including a final line break, but no arguments or additional text. Invalid JSON, non-string entries, malformed names and duplicate names within or across lists fail before inference or publication. Unknown commands receive no acknowledgement and start no model.

Pass the same trusted lists to every composed operation. Each operation revalidates the original GitHub event against those lists; changing the selected command's routing or forging the request is rejected. Define the lists from trusted caller configuration, never from PR content or the comment itself. The [composed example](examples/composed.yml) uses scalar YAML anchors to declare each list once; the [matrix example](examples/multi-stream.yml) gives each stream its own lists.

With custom lists the supplied workflow prefilters slash-prefixed comments, then validates exact commands in `authorize`. An unknown slash command can therefore start an authorization job without analysis or publication. The caller can add a narrower event filter. The composed example uses this coarse prefilter too. With default inputs the supplied workflow retains its historical `/review` and `/improve` prefilter.

## Configure the native engines

OpenCode JSON/JSONC and PR-Agent TOML stay in their native formats. The bundled profiles are overridable defaults, not a renamed model or budget catalog. Native PR-Agent presentation settings, including `config.output_run_details`, survive the complete dry-run Markdown through isolated publication.

### Native configuration sources

OpenCode receives the bundled profile as global defaults, the trusted project's configuration and configuration directories, and native inline invocation settings. PR-Agent receives a bundled native host profile, the frozen repository settings, and native environment overrides through its own loader. `PR_AGENT_EXTRA_CONFIG_URL` may select a repository-relative trusted TOML file instead of the bundled host profile; this replaces that host-default layer, after which normal repository settings still apply. `OPENCODE_CONFIG` and `OPENCODE_CONFIG_DIR` must also be canonical repository-relative paths. Remote or host instruction sources, moving cross-repository settings repositories, and sibling-repository instruction context are rejected.

For another primary provider, select its model and connection settings in the native configuration and supply that provider's native credential variables. For invocation overrides, OpenCode accepts `OPENCODE_CONFIG_CONTENT` as a JSON object serialized into a string; PR-Agent accepts its native `SECTION__KEY` environment names. The engines retain their own merge and list semantics.

The pinned OpenCode 2.2.6 default-model resolver can omit a variant supplied through a global `model#variant` declaration. The bundled profiles and [native project example](examples/opencode.jsonc) therefore use native per-model settings for reasoning levels; tests verify the actual model request parameters. See the [pinned native resolver](https://github.com/anomalyco/opencode/blob/dc2ffcf8bf26f9e669b6aa22b95f50e12be15e06/packages/core/src/model-resolver.ts#L524).

### Select the model and effort

The reusable workflow adds native settings to `provider-env` only for variables that are set. An unset variable leaves the trusted project's native files and the bundled profiles in control. Consumer workflows contain no model or effort JSON.

| Variable                                | Bundled value                       | Meaning                                                         |
| --------------------------------------- | ----------------------------------- | --------------------------------------------------------------- |
| `REVIEWRELAY_ANALYSIS_MODEL`            | `opencode-go/deepseek-v4.1-flash`   | Full native `provider/model` id for OpenCode analysis.          |
| `REVIEWRELAY_ANALYSIS_EFFORT`           | `high`                              | OpenCode reasoning effort, primary and fallback routes.         |
| `REVIEWRELAY_SYNTHESIS_MODEL`           | `openai/deepseek-v4.1-flash`        | Full native `provider/model` id for primary PR-Agent synthesis. |
| `REVIEWRELAY_SYNTHESIS_EFFORT`          | `high`                              | PR-Agent reasoning effort, primary and fallback routes.         |
| `REVIEWRELAY_OPENROUTER_FALLBACK_MODEL` | `deepseek/deepseek-v4.1-flash-1017` | OpenRouter fallback model for both engines.                     |
| `REVIEWRELAY_FALLBACK_ENABLED`          | unset                               | Sets `manualFallback`, including `false` over a trusted config. |
| `REVIEWRELAY_EXCLUDE_GLOBS`             | `[]`                                | Caller `overrides` only; excluded primary-diff globs.           |

`REVIEWRELAY_ANALYSIS_MODEL` derives the provider from the first slash, so any provider can serve analysis; a short id without a slash keeps the bundled profile's provider. `REVIEWRELAY_SYNTHESIS_MODEL` takes the full `provider/model` id unchanged for primary PR-Agent synthesis and keeps its post-slash id in `additional_reasoning_effort_models`. The two variables are independent: changing one does not change the other engine, and neither changes the OpenRouter fallback identifier. Set them in the consumer's repository variables, not in the workflow file.

`REVIEWRELAY_EXCLUDE_GLOBS` is not injected by the reusable workflow: the caller passes it through `overrides`, as shown in the [caller example](examples/workflow.yml). Timeouts, budgets, presentation and instructions remain in the project's native configuration files.

### Credentials and provider-env

Pass credentials through the `provider-env` secret. Its `opencode` and `pr-agent` objects map native environment names to string values; an optional `fallback` object isolates fallback credentials. Runtime/launcher variables, GitHub identity, and publication controls are reserved. OpenAI-compatible transport receives a stable consumer/PR conversation header by default through the native `OPENAI_CUSTOM_HEADERS` setting; callers can replace it using that native environment variable.

A value already present in `provider-env` wins over an injected setting. Direct action callers pass the complete `provider-env` themselves; reusable workflow callers supply only credentials:

```json
{
    "opencode": { "OPENCODE_API_KEY": "<configured Actions secret>" },
    "pr-agent": { "OPENAI__KEY": "<configured Actions secret>" },
    "fallback": {
        "opencode": { "OPENROUTER_API_KEY": "<configured Actions secret>" },
        "pr-agent": { "OPENROUTER__KEY": "<configured Actions secret>" }
    }
}
```

Configuration fingerprints include native noncredential overrides, so changing a token budget invalidates reuse while rotating a credential does not.

### Safety constraints

ReviewRelay owns the safety constraints: frozen revisions, inspection-only OpenCode permissions, repository context from the frozen base, generation without native publication, explicit failure propagation, and coordinated fallback. Do not enable `config.publish_output`, native `fallback_models`, or `config.repo_context_from_default_branch` in PR-Agent files; conflicting settings fail. When the default `.pr_agent.toml` is absent at the frozen base, native repository-settings loading is disabled to prevent its fallback to a moving default branch. Include the selected repository TOML when opting into native per-directory settings. Executable OpenCode extensions, MCP configuration, and custom SDK package declarations are outside the inspection sandbox; use the pinned runtime's built-in providers and declarative settings.

## Focus and performance

Give both engines the intended review mission through trusted native instructions. A named stream isolates state; it does not specialize the generic analysis automatically. PR-Agent extra instructions alone do not constrain OpenCode. Verify the archived analysis stayed in scope before enabling automatic specialized review. The [adoption skill](skills/review-relay/SKILL.md#keep-the-review-focused-and-measurable) explains configuration and measurement practices.

Compare equivalent fresh reviews or continuations on frozen revisions, separating setup and publication from model time. Use the existing stage logs and native session/report data; report finding quality alongside latency. Exclusions filter the primary diff while retaining supporting inspection context. Native effort and model choices remain independently configurable; no universal time, token or step ceiling is imposed.

An engine upgrade changes exact archive compatibility and can require a complete first review. Reports, sessions and performance evidence remain under consumer access controls.

## Compose operations

[The composed example](examples/composed.yml) demonstrates independent jobs using the same action. Each action prepares a trusted consumer checkout, so place it before steps that depend on a different checkout. Generation jobs must have a read-only repository/PR token; their advisory check permission is separate. The publisher receives no `provider-env` and runs no model. `/improve` archives native suggestions and their effective native suggestion settings, then the publisher uses the pinned native suggestion validator and formatter with inference disabled. Invocation and fallback presentation settings therefore survive the isolated publication stage.

| Operation    | Inputs                                                                              | Outputs                                                       |
| ------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `authorize`  | GitHub event, configuration, provider environment                                   | `allowed`, `command`, frozen `request`, `concurrency-group`   |
| `analyze`    | `request`, same configuration and provider environment                              | Analysis `artifact-id`, or `skipped`                          |
| `synthesize` | `request`, analysis `artifact-id`, same configuration and provider environment      | Synthesis `artifact-id`, recovery `state`                     |
| `improve`    | Authorized improve `request`, configuration and provider environment                | Suggestions `artifact-id`                                     |
| `publish`    | `request`, synthesis or suggestions `artifact-id`; no provider environment          | Publication `state`, review `publication-url` when applicable |
| `finish`     | `request`, `results` JSON for analyze/synthesize/improve/publish, skipped and state | Completes the advisory check                                  |

Treat `request` as an opaque value returned by authorization. It is bound to the original event, actor, run, caller workflow, frozen base/head, and configuration fingerprint. Manual permission is checked again before inference and publication. Advanced callers own orchestration, permissions, finalization, and concurrency; copy the example's per-PR serialization.

## Review output

The bundled primary and fallback TOML profiles enable native risk assessment, failure modes and priority files. Override these through native `pr_reviewer.require_risk_assessment`, `require_failure_modes` and `require_priority_files`; repository settings and invocation overrides retain their existing precedence. Custom host profiles replace bundled defaults as before. No merge recommendation is enabled by ReviewRelay.

The review retains native PR-Agent Markdown, including `config.output_run_details` when enabled. ReviewRelay appends the final OpenCode report and pipeline details by default; disable either through `includeAnalysisReport` or `includePipelineDetails`. The reference issue comment keeps its native incremental anchor and stream identity without duplicating the report. Tests present in a diff do not imply tests were executed: inspection runs no PR code.

OpenCode counters cover only the successful current attempt, excluding imported history and failed attempts; cached input is separate. Pass durations include retry waits within that operation. Elapsed pipeline time runs from GitHub run creation to publication preparation, including job queues and manual rerun waits, and is not the completed workflow duration. Missing measurements are marked unavailable. No cross-engine token total or unreported cost is inferred. Replaying publication preserves the existing review and its measured cutoff.

The complete UTF-8 review must fit GitHub's 65,536-byte limit, including markers and details. Only the OpenCode report may be shortened, into an explicitly labeled escaped excerpt linking to the complete consumer-owned artifact. Native findings are never truncated; an oversized irreducible review fails before publication. The publication bundle carries the verified report across the isolated job boundary, not the native session or reasoning. Artifact links require consumer access and stop working after retention expiry. An upgrade requires fresh compatible context; old native references remain recognized.

## Workflow trust boundary

Every job capable of uploading artifacts in a workflow run containing ReviewRelay must belong to the same trusted domain as the review jobs. Verify the complete caller, including reusable workflows, third-party actions, scripts and dependencies executed by its other jobs. Keep builds that execute reviewed head code or less trusted dependencies in a separate workflow. The supplied review workflow and composed examples execute trusted review tools and inspect PR source as data.

GitHub artifact metadata identifies the caller workflow and run. ReviewRelay verifies that provenance, compatibility and payload checksums; those checks do not authenticate the producing job against other artifact-capable jobs in the same run. Streams isolate review state within this shared trust domain. A recomputed checksum cannot establish trust in a substituted archive, and imported native sessions can contain authority such as permission settings. Supporting jobs with different trust levels in the same run requires additional producer authentication and session-authority controls; this release supports the whole-caller trust boundary above.

## Retention, continuation, and recovery

Reports and native session exports stay in consumer Actions artifacts. They can contain source excerpts and complete conversations; artifact visibility follows that repository's GitHub access policy. The public tool repository receives none of this content. Explicit provider credential values are redacted before archival; no general source-code secret scanner is implied.

Operations download artifacts by ID and verify GitHub producer metadata, consumer identity, schema, exact engine/runtime compatibility, effective configuration fingerprint, frozen revision, native scope, reconstructed diff, and payload checksums. Callers never handle OpenCode's internal session storage. Unknown formats and expired, corrupt, incompatible, or wrong-producer artifacts fail explicitly.

The pinned [native incremental history](https://github.com/The-PR-Agent/pr-agent/blob/efdde4afe14aa401a3889012c7f3e9ef3081a430/pr_agent/git_providers/github_provider.py) uses commit timestamps relative to the previous review reference. A commit created before that reference can require a complete review when no matching archived context exists. Create qualification continuation commits after the preceding review completes; do not rewrite project history merely to force reuse.

Use **Re-run failed jobs** on the same Actions run to reuse a completed analysis after synthesis failure. A new request on the same unpublished head can also reuse a verified report and session when the frozen inputs and publication coverage match. Its pipeline details identify the original producer and report that OpenCode did not run again. If a review already exists on the head, retry its original publisher to recover a missing native reference.

A new request on a descendant can import the most advanced compatible completed session from the same caller workflow and stream, including from a failed run. PR-Agent still selects the native publication scope and synthesizes against its complete diff. The default `delta` focuses OpenCode on changes since the checkpoint and supplies the publication diff for consolidation. Set `analysisResumeMode: "full"` in trusted orchestration configuration or caller overrides to reexamine the publication scope with the imported session. Even an empty filtered delta triggers consolidation when the unpublished publication diff remains. The current snapshot and changed supporting files can affect earlier findings.

Analysis artifact format 4 records publication coverage and the OpenCode inspection range separately. Missing, expired, or incompatible history and unproven coverage fall back to a complete review with an explicit summary. Corruption of the selected compatible archive fails the request. Earlier artifact formats are incompatible. Changes to the frozen base, relevant configuration, recorded engine sources, native profiles, or runtime pins can require fresh context. A PR advance requires a new authorization before synthesis or publication. Completed analysis on the earlier frozen revision remains eligible as a checkpoint.

Publication verifies the live revision, writes the review on the frozen head, and checks again before adding the native history reference. A concurrent PR update can therefore fail a run after a correctly anchored review already exists. Retries reconcile hidden archive-bound markers before creating another review, reference, or suggestion. Partial publication remains a failure until its missing effects are confirmed; inference is not repeated to repair publication.

## Develop and verify

Production execution has no npm dependencies. Development uses the lockfile with npm, Socket Firewall, disabled lifecycle scripts, and a seven-day release-age gate. Run `sfw npm ci`, `npm test`, and `npm run check`. `npm run format` formats task files with the pinned Oxfmt version.

`REVIEW_OPERATION=validate node bin/install-runtime.mjs` prepares the checksum-pinned actionlint and writes `ACTIONLINT_BIN` to `GITHUB_ENV`. Set it directly when running outside Actions, then run `npm run check:workflows`. The checker resolves `$/action` to the local action only for actionlint 1.7.12's static interface checks; hosted qualification must establish GitHub's self-reference behavior.

`REVIEW_OPERATION=analyze node bin/install-runtime.mjs` prepares the pinned image and CLI and writes `OPENCODE_BIN` to `GITHUB_ENV`. With that variable set, run `npm run test:native`. Native tests use the real pinned binaries, real PR-Agent/PyGithub, finite external HTTP fixtures, and a local model stub. The native tokenizer library prepares and verifies its own cache once; fixtures then run without external network access. These checks establish native instruction delivery, session continuation, rendering, and suggestion publication/replay against the fixtures, not hosted GitHub or live model-provider compatibility.

Release versions belong to `runtime.json`. Publish a stable tag only after [both hosted qualification paths](docs/qualification.md) pass on the frozen candidate. Upgrades to the pinned OpenCode or PR-Agent versions require their own qualification.

## License

ReviewRelay's source is licensed under [Apache-2.0](LICENSE). The separately downloaded OpenCode and PR-Agent distributions retain their upstream licenses.
