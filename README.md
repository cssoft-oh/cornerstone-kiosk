# Cornerstone Kiosk

Public-facing kiosk terminal for arresting officers to queue an inmate into Jail's booking flow.

Hosted at **kiosk.cornerstonetech.online**.

## What it does

The kiosk lives at the sally-port / booking-desk lobby. When an arresting officer walks in with a subject, they:

1. Unlock the kiosk with its agency-managed shared station password and enter a name/badge label. This label is self-reported; Jail staff verify booking.
2. Walk through a 4-step wizard:
   - **Inmate** — last / first / middle / DOB / sex / SSN
   - **Arresting officer** — agency / officer / badge / arrest time / location
   - **Charges** — searches Jail's ORC / statute library and adds each charge (custom codes allowed)
   - **Review & Submit**
3. On submit, the intake POSTs to Jail's public `/api/public/kiosk-arrests` endpoint. It queues in Jail under **Pending Completion**.
4. The kiosk auto-locks after submit (90 s) or on 5-minute idle. Booking-officer takes it from there — Jail opens the submission, searches for existing/prior inmates by name + DOB + SSN, and merges into a full booking (or creates a fresh lifetime record).

## Architecture

Single static HTML + JS + CSS. **No build step, no server code in this repo.** Deploys directly to Azure Static Web Apps.

```
cornerstone-kiosk/
  index.html                        Lock screen + wizard shell
  app.js                            Login, wizard, charge autocomplete, submit
  styles.css                        Full-screen kiosk styling
  staticwebapp.config.json          SWA routing + headers (SPA fallback)
  .github/workflows/deploy.yml      Azure SWA deploy on push to main
```

## Configuration

Jail administrators manage the shared station password, enabled status and session length under **Facility Settings → Kiosk station access**. Passwords are salted/hashed on Jail's server and are not shipped in this repository. Rotating the password, changing session length or disabling access ends existing station sessions.

The client uses `window.CSKioskConfig.apiBase` when provided, otherwise the demo Jail API. The station token stays in memory, never in a URL or persistent browser storage. Idle lock is five minutes; post-submit lock is 90 seconds.

## State charge catalog and submission

The catalog adapter requests selected-state metadata first. Large immutable
revisions use bounded station-session searches fenced to that state and revision;
the complete catalog is not downloaded at unlock. Older Jail responses containing
full small-catalog rows remain supported. PACC/MCL identifiers, source versions
and effective/expiry dates are visible before selection and retained as selection
provenance. A shared display code never collapses distinct PACC identities.

Deploy Jail's compatible paging API first. Do not activate a large imported
revision until both deployments and station searches are verified. This release
does not import source data or change any active catalog pointer.

Unlock, catalog access and logout use `POST /api/public/kiosk-session`. The selected-state catalog reuses its revision to avoid repeatedly downloading unchanged rows. There is no hard-coded substitute catalog: unavailable configuration is visible and staff can retry.

Each arrival POST to `/api/public/kiosk-arrests` carries the server-validated station token and stable submission ID. Server provenance overrides any forged operator label. A duplicate retry cannot overwrite changed data. Expired sessions retain the held arrival while the same operator unlocks again, or they can explicitly discard it. Staff reads/claim/complete remain protected by real Jail permissions.

CORS permits the deployed Kiosk and configured localhost origins. Server password checks, expiry, revocation, rate limits and audit records are implemented in Cornerstone Jail; the Kiosk repository remains a static client.

## Provisioning

**One-time setup** (owner / SRE):

```bash
# 1. Provision the Static Web App in Azure
az group create --name rg-cornerstone-kiosk-prod --location eastus2
az staticwebapp create \
  --name swa-cornerstone-kiosk \
  --resource-group rg-cornerstone-kiosk-prod \
  --location eastus2 \
  --sku Standard \
  --source https://github.com/cssoft-oh/cornerstone-kiosk \
  --branch main \
  --app-location "." \
  --output-location ""

# 2. Get the deploy token and add it to the GitHub repo as
#    AZURE_STATIC_WEB_APPS_API_TOKEN_KIOSK
az staticwebapp secrets list \
  --name swa-cornerstone-kiosk \
  --resource-group rg-cornerstone-kiosk-prod \
  --query properties.apiKey -o tsv

# 3. Bind the custom domain
az staticwebapp hostname set \
  --name swa-cornerstone-kiosk \
  --resource-group rg-cornerstone-kiosk-prod \
  --hostname kiosk.cornerstonetech.online

# 4. Add the CNAME in your DNS provider:
#    kiosk.cornerstonetech.online → <the swa's default hostname>.azurestaticapps.net
```

## Kiosk hardware notes

- Full-screen browser on a dedicated Windows/Chromebook/iPad terminal at the sally-port.
- Set the browser home page to `https://kiosk.cornerstonetech.online/`.
- Enable "kiosk mode" in the browser to hide chrome and disable the URL bar.
- Physical keyboard preferred over on-screen for badge number entry.
- On any 5-minute idle, the kiosk auto-returns to the lock screen; no data leaks between officers.

## Development

To try the kiosk locally:

```bash
# Any static-file server works.
npx serve . -l 8090
# → http://localhost:8090
```

Use a configured development origin and a station password managed in Jail. Run `node --check app.js` and `node --test tests/*.test.mjs` before deployment. Tests use synthetic credentials only. Never commit a station password.
