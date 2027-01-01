# submit-quiz-lead

Public Appwrite Function that stores one ads-quiz lead from nevermoreapp.com. The marketing site is HubSpot CMS and is not in this repo. This function writes `quiz_leads` with a server key. The table grants no `any`, guest, or user read or write.

This pull request does not deploy the function, does not run `appwrite push`, and does not create the table on the production project `690e3baa001394c27759`.

## Environment variables

Set values in the function settings. Names only are in `appwrite.config.json`.

- `APPWRITE_ENDPOINT` — Appwrite API endpoint. Falls back to `APPWRITE_FUNCTION_API_ENDPOINT`.
- `APPWRITE_PROJECT_ID` — project id. Falls back to `APPWRITE_FUNCTION_PROJECT_ID`.
- `APPWRITE_API_KEY` — server API key with row write. Falls back to the execution header `x-appwrite-key`.
- `APPWRITE_DATABASE_ID` — database id. When unset, the function uses `6912007500389741ee0f`.
- `APPWRITE_QUIZ_LEADS_COLLECTION_ID` — table id. When unset, the function uses `quiz_leads`.
- `QUIZ_LEAD_ALLOWED_ORIGINS` — comma-separated origins. Default: `https://nevermoreapp.com,https://www.nevermoreapp.com`. Host-only values are treated as `https://` origins.

Execute permission is `any` so the marketing form can POST. There is no schedule.

## Create the table on staging

`appwrite.config.json` now lists `quiz_leads` only. Do not run `appwrite push tables` against production from this partial schema.

On a staging project:

```sh
APPWRITE_ENDPOINT=https://nyc.cloud.appwrite.io/v1 \
APPWRITE_PROJECT_ID=<staging-project-id> \
APPWRITE_DATABASE_ID=<staging-database-id> \
APPWRITE_API_KEY=<staging-server-key> \
node scripts/setup-quiz-leads.mjs
```

The script refuses project `690e3baa001394c27759`. Equivalent CLI steps, still on staging:

```sh
appwrite tables-db create-table --database-id <staging-database-id> --table-id quiz_leads --name quiz_leads --permissions [] --row-security false
appwrite tables-db create-email-column --database-id <staging-database-id> --table-id quiz_leads --key email --required true
appwrite tables-db create-string-column --database-id <staging-database-id> --table-id quiz_leads --key phone --size 40 --required false
appwrite tables-db create-float-column --database-id <staging-database-id> --table-id quiz_leads --key score --required false
appwrite tables-db create-string-column --database-id <staging-database-id> --table-id quiz_leads --key result --size 500 --required false
appwrite tables-db create-string-column --database-id <staging-database-id> --table-id quiz_leads --key pov --size 200 --required false
appwrite tables-db create-string-column --database-id <staging-database-id> --table-id quiz_leads --key utm_source --size 200 --required false
appwrite tables-db create-string-column --database-id <staging-database-id> --table-id quiz_leads --key utm_medium --size 200 --required false
appwrite tables-db create-string-column --database-id <staging-database-id> --table-id quiz_leads --key utm_campaign --size 200 --required false
appwrite tables-db create-string-column --database-id <staging-database-id> --table-id quiz_leads --key fbclid --size 500 --required false
```

Then:

```sh
appwrite tables-db create-datetime-column --database-id <staging-database-id> --table-id quiz_leads --key created_at --required true
appwrite tables-db create-index --database-id <staging-database-id> --table-id quiz_leads --key email --type key --columns email --orders ASC
appwrite tables-db create-index --database-id <staging-database-id> --table-id quiz_leads --key created_at --type key --columns created_at --orders ASC
```

Leave table permissions empty.

## Example curl POST

Use the function domain (synchronous). Replace the host with the domain shown on the function after it is deployed.

```sh
curl -i -X POST 'https://<submit-quiz-lead-domain>/' \
  -H 'Origin: https://nevermoreapp.com' \
  -H 'Content-Type: application/json' \
  -d '{
    "email": "ada@example.com",
    "phone": "555-0100",
    "score": 82.5,
    "result": "steady",
    "pov": "self",
    "utm_source": "facebook",
    "utm_medium": "paid",
    "utm_campaign": "quiz-dec",
    "fbclid": "fb.123"
  }'
```

Success is `201 {"ok":true}`. Invalid email is `400`. A write failure is `202 {"ok":false}` so the quiz can still show results. Bodies over 10KB and a filled honeypot field (`website`, `honeypot`, or `company_website`) are rejected.

## HubSpot form embed

Keep the existing HubSpot submit path. Fire the Appwrite POST without awaiting it and without calling `preventDefault`.

```html
<script>
  (function () {
    var ENDPOINT = 'https://<submit-quiz-lead-domain>/';
    document.addEventListener('submit', function (event) {
      var form = event.target;
      if (!form || form.getAttribute('data-nevermore-quiz') !== '1') return;
      var data = new FormData(form);
      var payload = {
        email: data.get('email') || '',
        phone: data.get('phone') || '',
        score: data.get('score') || '',
        result: data.get('result') || '',
        pov: data.get('pov') || '',
        utm_source: data.get('utm_source') || '',
        utm_medium: data.get('utm_medium') || '',
        utm_campaign: data.get('utm_campaign') || '',
        fbclid: data.get('fbclid') || '',
        website: data.get('website') || ''
      };
      fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
        mode: 'cors'
      }).catch(function () {});
    }, true);
  })();
</script>
```

Mark the quiz `<form>` with `data-nevermore-quiz="1"`. Leave a visually hidden `website` input empty for people; bots that fill it are rejected.

## Count a week's leads against Meta

In the Appwrite console, open table `quiz_leads` and filter `created_at` to the same seven-day window used in Meta Ads Manager. The row count is the stored lead total for that week. Compare it with Meta's lead count for the quiz campaign. Optional: list rows whose `utm_source` is the Meta campaign source.

```sh
appwrite tables-db list-rows \
  --database-id <database-id> \
  --table-id quiz_leads \
  --queries '{"method":"greaterThanEqual","attribute":"created_at","values":["2026-12-22T00:00:00.000Z"]}' \
  --queries '{"method":"lessThan","attribute":"created_at","values":["2026-12-29T00:00:00.000Z"]}'
```

Use the `total` field from that list. About 110 leads/week is the current marketing-site volume this table is meant to capture.
