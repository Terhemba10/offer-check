# Offer Check

A job seeker pastes a recruiter message or offer letter and gets warning signs with evidence.
The "How it works" page shows every step of the real run, live.

It cannot prove an offer is real. It never says "safe" or "genuine".

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["React app<br/>New check · History · How it works · About"]
  end
  subgraph Server["Node + Express (one instance)"]
    API["API<br/>session, rate limit, validation"]
    RUN["Runner<br/>timeouts, 3 attempts, resume"]
    E["1. Read the message"]
    S["2. Sender domain"]
    A["3. Domain age"]
    C["4. Careers page"]
    F["5. Red flags"]
    R["6. Report"]
    NET["Safe fetch<br/>public addresses only"]
  end
  DB[("PostgreSQL<br/>runs, steps")]
  WEB["Employer website"]
  RDAP["RDAP registries"]

  UI -- "POST /api/runs" --> API
  API -- "server-sent events" --> UI
  API --> RUN
  RUN --> E
  E --> S & A & C & F
  S & A & C & F --> R
  A --> NET
  C --> NET
  NET --> RDAP
  NET --> WEB
  API <--> DB
  RUN <--> DB
```

## API

| Method and path | What it does |
| --- | --- |
| `POST /api/runs` | Start a check. A repeated `idempotencyKey` returns the same run. |
| `GET /api/runs` | This session's checks. |
| `GET /api/runs/:id` | One check with its steps. |
| `GET /api/runs/:id/events` | Live updates (server-sent events). |
| `POST /api/runs/:id/retry` | Run only the unfinished steps. |
| `DELETE /api/runs/:id` | Delete a check. |

## Verdicts

- **Warning signs found**: at least one check found a warning, even if another failed.
- **No warning signs found in the checks that ran**: every check finished, none warned, and at least one
  of the sender, domain age or careers checks could verify something.
- **Incomplete**: a step failed, or nothing about the employer could be verified.

"Couldn't verify" is never shown as a pass.

## Run it on your computer

Needs Node 22 or newer.

```sh
npm install
npm run dev
```

Open http://localhost:5173. This starts a private PostgreSQL inside `.localdb/`, so nothing else
needs installing. To use your own database, set `DATABASE_URL` first.

```sh
npm test            # unit, API, recovery and security tests
npm run typecheck
npm run build && npm start   # production build; needs DATABASE_URL
```

## Put it on Replit

1. Zip the project **without** `node_modules`, `dist`, `.localdb`, `.localdb-test` and `.env`.
2. Go to https://replit.com/import, choose **ZIP**, upload the file and select **Import**.
3. Open **Database** (Tools pane, under Replit Cloud). Replit sets `DATABASE_URL` for you.
   The tables are created when the server starts.
4. Press **Run** and try a check in the preview.
5. Select **Publish**. Keep the type **Autoscale**. Under **Adjust settings > Machine configuration > Edit**,
   set **Max machines** to **1**. Publishing may ask for a payment method; check Replit's current pricing.
6. Open the published address and run one check, then check that History shows it.

Why one machine: live updates, rate limits and restart recovery are kept by a single server.
With two, starting one machine would mark the other's running steps as failed.
On Autoscale a run that is interrupted when the machine sleeps can be resumed with "Retry failed steps".

## Limits

- The message rules are English pattern matching. They can miss scams and can flag honest messages.
- Domain age is unavailable for endings whose registry has no RDAP service.
- Careers pages that need JavaScript show "Couldn't verify".
- Without a website typed by the user, the website comes from the message, which a scammer controls.
- Checks are stored until the user deletes them. There is no automatic clean-up.
- History belongs to one browser. Clearing cookies loses access to it.
