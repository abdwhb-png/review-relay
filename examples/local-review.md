# Local review example

From the reviewed repository's checkout, fetch the PR's target branch and head. Configure a read-only `GH_TOKEN` for the repository and the model credentials for the selected profiles through your local secret store.

```sh
git fetch origin main pull/42/head
node /path/to/review-relay/bin/review-relay.mjs review \
  --pr https://github.com/OWNER/REPOSITORY/pull/42 \
  --config-path .reviewrelay.localization.json \
  --overrides-file /path/to/review-overrides.json
```

Use a stream configuration committed to the PR's base. An optional overrides file can disable the OpenCode annex while keeping pipeline measurements in the Markdown.

```json
{
    "includeAnalysisReport": false
}
```

The command prints the report paths after checking the frozen revision. Use the same command after a failed synthesis to reuse compatible analysis. See [Local review](../README.md#review-a-pull-request-locally) for prerequisites, provider settings and checkpoint recovery.
