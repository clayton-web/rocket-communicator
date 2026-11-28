# Vercel verification checklist

Fill this on your phone in the Vercel dashboard. Do not paste tokens, keys, or env var values. Write "set" or "not set" only.

Where to tap: Vercel → project → **Settings** and **Deployments**. The deployment that serves the public site is the one marked **Current** on the production domain.

## Communicator project

| Field                                        | Where                                                  | Your note                |
| -------------------------------------------- | ------------------------------------------------------ | ------------------------ |
| Project name and id                          | Settings → General                                     |                          |
| Connected Git repository                     | Settings → Git                                         |                          |
| Production branch                            | Settings → Environments → Production → Branch Tracking |                          |
| Auto-assign custom production domains        | Same Branch Tracking section                           | on / off                 |
| Public hostname                              | Settings → Domains, the production domain              |                          |
| Deployment id serving that domain            | Deployments, the row marked Current for that domain    |                          |
| That deployment's own `.vercel.app` hostname | Same row, visit the deployment                         |                          |
| Git commit SHA on that deployment            | Same row, commit line                                  |                          |
| Production env var names only                | Settings → Environment Variables, filter Production    | names only, never values |

## PM project `rocket-pm-dashboard-app`

Same taps. One extra row:

| Field                       | Where                 | Your note                        |
| --------------------------- | --------------------- | -------------------------------- |
| Context-credential variable | Environment Variables | present or absent, not the value |

Also note the connected Git repository and branch. Do not assume the public GitHub repo `rocket-pm-dashboard` is the one Vercel builds until this table says so.

Send the filled tables back. Leave secrets out.
