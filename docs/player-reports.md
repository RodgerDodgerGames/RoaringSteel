# Player reports

How to work with the reports players send from the game's **Send feedback**
form. Each one is filed as an issue in this repo, labeled `player report`,
plus `bug` or `enhancement`, plus `preview` if it came from
dev.roaringsteel.com. A bug report may carry the player's game, which is kept
privately in the R2 bucket `roaring-steel-report-games`, named after the
issue's number.

The commands below ask Cloudflare through Wrangler. Log in once first:

```sh
npx wrangler login
```

## Download a report's saved game

```sh
npm run report-game 312
```

This writes `report-312.json` into the folder you're in. Open it with the
game's Load Game. Both sites share the bucket, so the issue number is all
it needs. If the issue has no saved game, it says so.

## Throw away a junk report

Delete the issue. Its saved game is deleted with it.

```sh
gh issue delete 312 --yes
```

Closing an issue keeps its saved game. Nothing is deleted for its age.

## If a saved game outlived its issue

GitHub tells the Worker about each deleted issue through a webhook, but it
doesn't retry a delivery that failed. To find failed ones and send them again:

```sh
repo=repos/RodgerDodgerGames/RoaringSteel
# The webhooks, one per site
gh api $repo/hooks --jq '.[] | "\(.id) \(.config.url)"'
# A webhook's recent deliveries that didn't succeed
gh api $repo/hooks/HOOK_ID/deliveries \
  --jq '.[] | select(.status_code >= 300) | "\(.id) \(.status_code) \(.action) \(.delivered_at)"'
# Send one again
gh api -X POST $repo/hooks/HOOK_ID/deliveries/DELIVERY_ID/attempts
```

Or delete the saved game yourself:

```sh
npx wrangler r2 object delete roaring-steel-report-games/312.json.gz --remote
```

## Reports held past the daily limit

Each site files at most 50 issues a day (UTC). Reports past that are kept
unfiled, without their saved games, and the first one past it files a single
"Daily report limit reached" issue. To read them:

```sh
npm run report-game -- --held             # roaringsteel.com
npm run report-game -- --held --preview   # dev.roaringsteel.com
```

Any one sender can also send only five reports an hour. Those past it are
turned away, not held.

## When the GitHub token expires

Reports fail, and players are told to try again later, until a new token is
stored. Make a fine-grained token for this repo only, with Issues: Read and
write and nothing else, then store it for each site:

```sh
npx wrangler secret put GITHUB_TOKEN --env=""        # roaringsteel.com
npx wrangler secret put GITHUB_TOKEN --env preview   # dev.roaringsteel.com
```

## Try the form locally

On localhost the form uses Turnstile's test widget, which always passes. Give
the Worker the matching test secret, and a GitHub token if you want issues
filed for real. Without a token, reports answer 503.

```sh
printf 'TURNSTILE_SECRET=1x0000000000000000000000000000000AA\n' > .dev.vars
npm run build
npx wrangler d1 migrations apply REPORTS --local --env=""
npx wrangler dev --env=""   # at localhost:8787
```

`.dev.vars` isn't committed. Add `--local` to `npm run report-game` to read
what `wrangler dev` kept.
