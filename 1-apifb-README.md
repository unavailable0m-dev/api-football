# ESPN Football API

Dependency-free Node.js 22 project. ESPN is the only match-data source. GitHub Actions refreshes persisted JSON; dynamic API requests read those stored files, never ESPN.

## Published endpoints

Verified anonymously on 2026-11-21. No token or sign-in required.

| Route | Live URL |
| --- | --- |
| all | https://api-football-vbqq.netlify.app/api/all |
| eng.1 | https://api-football-vbqq.netlify.app/api/eng.1 |
| esp.1 | https://api-football-vbqq.netlify.app/api/esp.1 |
| ita.1 | https://api-football-vbqq.netlify.app/api/ita.1 |
| ger.1 | https://api-football-vbqq.netlify.app/api/ger.1 |
| fra.1 | https://api-football-vbqq.netlify.app/api/fra.1 |
| uefa.champions | https://api-football-vbqq.netlify.app/api/uefa.champions |
| uefa.europa | https://api-football-vbqq.netlify.app/api/uefa.europa |
| uefa.europa.conf | https://api-football-vbqq.netlify.app/api/uefa.europa.conf |
| por.1 | https://api-football-vbqq.netlify.app/api/por.1 |
| ned.1 | https://api-football-vbqq.netlify.app/api/ned.1 |
| tur.1 | https://api-football-vbqq.netlify.app/api/tur.1 |
| sco.1 | https://api-football-vbqq.netlify.app/api/sco.1 |

Last started match per league:

| Route | Live URL |
| --- | --- |
| last-started (all 12 leagues) | https://api-football-vbqq.netlify.app/api/last-started |
| last-started/{league_id} | https://api-football-vbqq.netlify.app/api/last-started/eng.1 |

Raw aggregate: https://raw.githubusercontent.com/unavailable0m-dev/api-football/refs/heads/main/api/all.json

Raw last-started: https://raw.githubusercontent.com/unavailable0m-dev/api-football/refs/heads/main/api/last-started.json

Refresh health: https://raw.githubusercontent.com/unavailable0m-dev/api-football/main/api/health.json

The dynamic host is deployed on Netlify Free. Its routes read changing GitHub snapshots without redeploying for each data refresh. Deployment previews stay private; production is anonymously accessible.

## Project layout

- Stored aggregate: `api/all.json`
- Stored league: `api/leagues/{league_id}.json`
- Stored last-started aggregate: `api/last-started.json`
- Stored last-started league: `api/last-started/{league_id}.json`
- Dynamic last-started: `/api/last-started` and `/api/last-started/{league_id}`
- Refresh health: `api/health.json`
- Dynamic aggregate: `/api/all`
- Dynamic league: `/api/{league_id}`
- Per-match ESPN summary: `api/matches/{event_id}.json`, named by each match's `detail_file`

Use the Raw button on a JSON file in GitHub for its direct anonymous JSON URL. A public repository is required for anonymous Raw access. An actual serverless host or Node server is required for dynamic routes; a GitHub repository or Pages site alone does not execute them. The verified production links are listed above.

Supported IDs, checked against real ESPN league metadata: `eng.1`, `esp.1`, `ita.1`, `ger.1`, `fra.1`, `uefa.champions`, `uefa.europa`, `uefa.europa.conf`, `por.1`, `ned.1`, `tur.1`, `sco.1`.

## First setup

1. Keep this repository public for anonymous Raw access. Do not put passwords, account tokens or private content in it.
2. Enable GitHub Actions with repository contents-write permission. Run **Update ESPN snapshots** manually once. No npm install is required.
3. Inspect the run summary and `api/health.json`, and open `api/all.json` with GitHub's Raw button.
4. For dynamic hosting, import the repository into a compatible Node/Vercel host. The project includes one `api/[league].js` function and `vercel.json`. No ESPN credential or alternative sports API is needed. Vercel Hobby is only appropriate for eligible personal noncommercial use. Review the host's free limits and do not activate a paid plan without approval.
5. Check `/api/all`, each of the 12 league routes, and an invalid ID (must be 404) on the actual deployed host. This production HTTP check has passed for all 13 routes and invalid IDs. Repeat it after deployment changes.

## Local operation

```sh
npm test
npm run update
npm start
# GET http://localhost:3000/api/all
# GET http://localhost:3000/api/eng.1
```

`npm start` serves cached public GitHub snapshots, not uncommitted local snapshots. The updater writes local JSON and the workflow commits it. Data files contain no fabricated matches. Test fixtures exist only in tests, not in served data.

## Scheduling and source requests

The cron requests a run at minutes 2,7,12,...57 (every 5 minutes, offset from the busy hour boundary), with manual dispatch also available. GitHub can delay/drop runs and disable inactive scheduled public workflows. This is not a guaranteed five-minute service-level agreement. Runs are serialized with one concurrency group. Workflow timeout is 12 minutes. Failures are visible as failed runs after healthy data has been committed.

ESPN's tested scoreboard date-range query returned HTTP 400 in this environment. The updater queries individual UTC dates from three days back through seven days ahead, inclusive, and rechecks every previously cached match date outside that window. The three-day look-back is what keeps a match that was suspended, postponed or delayed around kickoff: it keeps its original date, so a later run only sees it again if that date is still queried. When a league has fewer than five upcoming (`pre`) matches, discovery follows ESPN's own season calendar whitelist in chronological order until at least five are found. It does not cap the result at five or discard live matches. The calendar search is bounded to one year ahead; if ESPN supplies no valid day-calendar whitelist, a bounded 90-day daily fallback is used. If the published schedule is exhausted, only real matches are returned and health reports `upcoming_count`, `upcoming_shortfall`, `discovery`, `queried_dates`, `searched_until` and `calendar_end`. A missing fifth match is never invented. A source outage still preserves prior valid data with stale status. There are normally 11 daily requests per league (132 per refresh), with extra requests only for tracked old dates or minimum-five discovery. Three league workers run concurrently with sequential date requests. Each request has a 20-second timeout and up to two retries. No safe ESPN rate or uptime guarantee is assumed.

## Last started matches, ten per league

`/api/last-started` returns, for each of the 12 leagues, up to ten matches that have actually been on: any match in progress first, then the most recent kickoffs. A fixture that has not kicked off is never returned, however close in time it is. `/api/last-started/{league_id}` returns the same entry for one league.

- Ordering: live matches first, each group newest kickoff first. Simultaneous kickoffs are all kept, so there is no arbitrary pick between them; only their order is fixed (by kickoff, then by event id).
- A match counts as started when it is live, or when it stopped after kickoff: finished, suspended, abandoned, delayed in play. Postponed and canceled fixtures never count, and neither does a `post` ESPN still reports on a `0'` clock.
- Each item is the match itself, flattened, and carries exactly the same fields with the same names and values as a match in the main feed, so one widget works against either file: `matches[0].date`, `matches[0].home_team`, `matches[0].state` (ESPN's `pre`/`in`/`post`) and every other field sit on the item, `espn` included. There is no nested `match` object. Two fields are added on the item: `match_state` (`live`, `finished`, or `stopped` for a match that kicked off and never completed) and `unverified`. `state` is left as the feed has it, which is why the started label is `match_state`. One value differs on purpose: `detail_file` is `null`, because the per-match detail file is pruned once a match leaves the feed and pointing at it would 404. `link` opens the full ESPN match page.
- Each league entry carries `found`, `count`, `requested`, `shortfall`, `live` (any of its matches is live), `live_count`, `state` (the `match_state` of `matches[0]`), `matches`, `history_checked_at`, `stale` and `note`. A league with fewer than ten says how many it has in `count` and `note`; nothing is padded or invented. A league with none is `found: false`, `count: 0`, `matches: []` and a `note`.
- `minute` on a finished item is the last minute it actually played, in ESPN's own clock format: `90'` with its stoppage time (`90'+4'`), `120'+2'` after extra time, or `120'` when a shootout decided it. It is the same `displayClock` string a live match carries, so one widget reads both. It is never `null` for a finished match, and it is never invented: a match ESPN gives no clock is left without one, and a `0'` clock is not time played.
- `unverified` marks a carried match whose status could still change (live or stopped). A finished result is final and is never flagged.
- The list is carried between runs, because finished matches leave the feed by design. A league holding fewer than ten is searched backwards through its own past, at most once every six hours, using ESPN's season calendar when it publishes one and day by day otherwise, up to 120 days back.
- A carried finished match from before this rule, or one whose clock ESPN had not sent yet, has its own kickoff day fetched once and the clock stored with it, so the value survives every later run instead of being re-requested.
- The stored files (`api/last-started.json`, `api/last-started/{league_id}.json`) change only when a match does, so freshness comes from `api/health.json`: `last_attempt` plus a `last_started` block of counts. The dynamic route adds `last_check` and `league_health`, and sets `stale` on the same 10-minute rule as the feed.
- The aggregate also reports `total_matches`, `live_count`, `finished_count`, `stopped_count`, `live_leagues` and `empty_leagues`, counting matches rather than leagues.

## Match correctness

- State comes only from `competitions[0].status.type.state`.
- `pre` and `in` are always retained. A `post` match is retained too unless ESPN marks it `completed`, so suspended, postponed, delayed and abandoned fixtures stay in the feed with their status. Only a confirmed final disappears on the next successful authoritative refresh.
- Teams, scores, clock, venue, broadcast and league names come from ESPN; unavailable values are `null`. Pre-game scores are `null`, and so are the scores of a match that never kicked off (postponed, canceled, or stopped with a `0'` clock), because ESPN's `0-0` there is a placeholder rather than a result. A match that stopped after kickoff keeps the score it had at that point, and its stopped clock proves it started.
- IDs are deduplicated; matches are sorted chronologically.
- A previously tracked upcoming or live match that ESPN stops returning is treated as uncertain, not assumed finished: the league is preserved and marked stale rather than silently erased. A previously tracked non-completed `post` match that ESPN stops returning at all is dropped and listed in `coverage.previously_tracked_absent`, so one abandoned fixture cannot freeze a league.
- Every league is updated independently. On an upstream failure its last valid matches and last-update timestamp remain, with `stale: true`. Other leagues continue.
- If the first fetch is incomplete, no partial all-league aggregate replaces a complete aggregate.

**An outage can preserve a match that has since ended.** It is impossible to both retain unverified cached data and guarantee all finals are removed while ESPN is unreachable. Never claim otherwise. Recovery rechecks the stored dates. The source has no supported public API contract; ESPN can change or block these endpoints.

## JSON and freshness

Each file has `last_update`, `total_matches`, `total_leagues`, `league_id`, `league_name`, `source`, `stale`, and `matches`. Aggregate league fields are `null`. Match entries have stable keys for ID, league, date, names, state/status, minute, teams, scores, venue and broadcast. All responses use arrays, including valid empty schedules.

### ESPN field coverage

Nothing ESPN sends is dropped. Every match entry carries the verbatim ESPN event under `espn`, so any field ESPN adds now or later is present without a code change. The same data is also flattened into named keys for direct use:

- Event level: `uid`, `short_name`, `season` (slug) and `season_full` (ESPN's whole season object), `link` (the gamecast URL: ESPN's summary link, else the event's own link, so a live match is never left with `null`), `links` (every ESPN link, including tickets and gamecast), `espn`.
- Status: `status_detail`, `status_short_detail`, `status_description`, `status_type_id`, `status_type_name`, `status_completed`, `status_clock`, `status_display_clock`, `period`, `minute`, plus the derived flags `live` (`state` is `in`), `finished` (`post` and completed) and `suspended` (`post` and not completed, which covers suspended, postponed, delayed and abandoned). `postponed`, `abandoned`, `canceled` and `delayed` say which of those it actually is, so a widget never has to label a postponed fixture "suspended". `minute` is the clock played: ESPN's `displayClock` while live, the last clock it reached once finished (ESPN's own final string, e.g. `90'+4'`, `120'+2'`, or `120'` for a match decided on penalties), and the clock a suspended, abandoned or delayed match stopped at. A postponed or canceled match has no minute, because ESPN's `0'` there is not time played.
- Competition: `competition_meta` (`id`, `uid`, `date`, `start_date`, `time_valid`, `recent`), `venue` (name) and `venue_details` (ESPN's venue object with address), `attendance`, `tickets`, `format`, `alt_game_note`, `broadcast` (joined names), `broadcast_raw`, `broadcasts_full`, `geo_broadcasts`, `situation`.
- Teams: `home_team`/`away_team` keep `name`, `abbreviation`, `logo` and add `id`, `uid`, `short_display_name`, `location`, `color`, `alternate_color`, `is_active`, `links`, `logos`, `venue`.
- Sides: `home`/`away` keep `id`, `form`, `records`, `stats`, `winner`, `shootout_score` and add `uid`, `type`, `order`, `home_away`, `raw_score` (ESPN's score string), `linescores`, `statistics` (full ESPN stat array, not only the name/value map), `leaders`, `probables`, `roster`, `curated_rank`, `advancement`, `records_full` (with type and abbreviation).
- Odds: `odds` keeps the first provider's summary and `odds_all` carries every provider object ESPN returns (spreads, moneylines, over/under, open/close).
- Editorial: `headline` and `headlines`, `notes` (headline strings) and `notes_full`, `details_full` (the complete scoring/card detail objects behind `events`).

League files also carry the league-level ESPN payload: `espn_league` (the whole ESPN league object, including season, logos and the season calendar), `season`, `day`, `provider`, `coverage` (the discovery report that previously lived only in health) and `extras`, which points at the per-league ESPN files: `standings/{id}.json`, `scorers/{id}.json`, `teams/{id}.json`, `news/{id}.json`.

A scoreboard fetched by date carries no season or day object, so `season` is filled from the league payload, which always has it, and `day` stays `null`. Each match's detail file holds ESPN's full summary plus a copy of the match entry; it is refetched every run while the match is live or near, and otherwise when that copy changed or after six hours, so the two copies never disagree.

Embedding the raw event makes the aggregate larger: a match entry is roughly 25 KB instead of 1.2 KB, `api/all.json` about 3 MB and a league file 0.2-1 MB. Clients that only need scores can keep reading the same stable keys.

`last_update` means the data file last changed, not the last successful check. Unchanged successful match payloads do not rewrite league files. A league file keeps its own timestamp, and `api/all.json` carries the newest of the twelve, because the aggregate last changed at its most recent league change. `api/health.json` is a small explicit heartbeat with `last_attempt`, each league's `last_success`, `last_change`, status/error and failed league list. It changes on checks even when scores do not, enabling stale detection. A failure/recovery changes the data file's stale flag but not its retained match payload.

Dynamic routes add `last_check` and `league_health` and compute `stale` when a league failed, its last success is older than 10 minutes, or only a fallback Raw-cache value was available. They use 30-second in-process and HTTP caches. This is not a global synchronized cache; CDN and Raw propagation can add delay. On upstream Raw failure a warm instance may return the retained snapshot marked stale; a cold instance without stored data returns 503, never fabricated matches. Invalid routes return 404 JSON; unsupported methods return 405. GET, HEAD and OPTIONS are supported; CORS allows anonymous reads. No tokens are required by clients.

The displayed age includes ESPN delay, workflow queue/fetch time, Git commit/Raw propagation, route caching and KWGT's own refresh interval. Polling a stale file faster cannot make scores live.

## Free-plan and usage boundaries

Standard Actions runners on public repositories are free within GitHub policies; this is a software data-publication workflow, not a permanently running runner, tunneling server or a workaround for scheduling limits. No Codespaces production server is used. Hosting and GitHub bandwidth/rate/resource limits still apply. Do not describe the service as unlimited. Review ESPN rights and provider terms before commercial redistribution.

## Tests and verification

`npm test` has 26 groups covering pre/in/post behavior, suspended/postponed/delayed/abandoned retention with a future kickoff, completed-only exclusion, live score changes, null fields, deduplication, malformed responses, old-date reconciliation, isolated failure preservation, aggregate JSON, unchanged writes, all 13 dynamic-route dispatches, invalid-ID 404, calendar expansion beyond seven days, retaining more than five upcoming, calendar-exhaustion shortfalls, full ESPN field retention (verbatim `espn` passthrough plus every flattened key), league-level ESPN metadata, the gamecast link fallback for live events, the season fallback from the league payload, distinguishable postponed/abandoned/canceled/delayed flags with stopped clocks, dropped null odds entries, null scores for matches that never kicked off, the aggregate `last_update`, the per-match detail refresh, and the Netlify adapter. Unit fixtures do not prove actual hosting. Live fetch, live Actions, anonymous Raw responses and actual hosted routes must be checked separately. See workflow logs for current upstream results.

## Netlify Free deployment

`netlify/functions/api.js` adapts the shared stored-data handler to Netlify's standard Node serverless Functions. It routes `/api/*` dynamically, with the same validated league list, cache, CORS, method handling and 404 behavior. `netlify.toml` pins Node 22, runs tests before building and publishes the small `public` landing page. Its build-ignore command skips data-only JSON commits. Runtime reads always use the current public GitHub snapshots, so refreshing scores never requires a redeployment.

The deployed Free account has a 300-credit monthly hard cap with no automatic recharge. A production deployment consumes credits, and compute, requests and transfer also count. At the cap service may stop until credits reset. This is free, not unlimited or guaranteed uptime. No payment card or hold is used. Do not upgrade without approval.

Pricing and policies: https://www.netlify.com/pricing/ and https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans . Netlify explicitly permits commercial products within Free plan limits: https://www.netlify.com/solutions/web-applications/ . ESPN redistribution rights are separate and are not granted by the hosting plan.
