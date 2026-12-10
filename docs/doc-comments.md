# Comments on the project documentation pages

Chris pins comments on his plan and design pages at `https://chrisquinn.ie/projects/q3/` (built elsewhere): he clicks part of a screen, writes, and the assistant picks the comment up. This repo holds only the store (migration `20261213100000_doc_comments`, tests `supabase/tests/doc_comments.sql`).

## Table `public.doc_comments`

| Column       | Type        | Rule                                                                  |
| ------------ | ----------- | --------------------------------------------------------------------- |
| `id`         | uuid        | primary key, default `gen_random_uuid()`                              |
| `project`    | text        | `^[a-z0-9-]{1,40}$`, e.g. `q3`                                        |
| `doc`        | text        | `^[a-z0-9-]{1,40}$`, e.g. `design`, `plan`                            |
| `target`     | text        | 1 to 200 characters: a screen or component id                         |
| `x`, `y`     | numeric     | null, or 0 to 1: the position within the target                       |
| `body`       | text        | 1 to 2,000 characters                                                 |
| `status`     | text        | `open` (default), `picked_up`, `done`                                 |
| `reply`      | text        | null; up to 4,000 characters, set by the assistant                    |
| `created_by` | uuid        | default `auth.uid()`; must be the caller on insert                    |
| `created_at` | timestamptz | set by the server on insert (a value sent by the browser is replaced) |
| `updated_at` | timestamptz | set by the server on insert and on every update                       |

## Access (PostgREST, row level security)

- **Who:** a signed-in staff member with the admin role (`public.is_admin()`). Anon gets nothing (`42501`); other staff see and add nothing.
- **Read:** every row: `GET /rest/v1/doc_comments?project=eq.q3&doc=eq.design&order=created_at`.
- **Add:** `POST /rest/v1/doc_comments` with `project`, `doc`, `target`, `body` and optionally `x`, `y` (`Prefer: return=representation` returns the row). A row with a status other than `open`, a reply, or another person's `created_by` is refused (`42501`).
- **Delete:** your own comment while it is `open`: `DELETE /rest/v1/doc_comments?id=eq.<id>`. Anything else matches no row.
- **No update** from the browser (`42501`): `status` and `reply` are the assistant's.
- **Limit:** at most 500 comments a day (Europe/Dublin) across everyone; the 501st is refused with `53400` ("too many comments today").

Sign-in is the staff console's: `POST https://api.chrisquinn.ie/q3-interiors/auth/v1/token?grant_type=password` with the anon key as `apikey`, then `Authorization: Bearer <access token>` on the REST calls. The gateway answers CORS for any origin, including `https://chrisquinn.ie` and `http://localhost:<port>`, on `/auth/v1/*` and `/rest/v1/*`, allowing the `authorization`, `apikey`, `content-type` and `prefer` headers (checked 2026-12-13; nothing was changed).

## For the assistant (database connection, `pass show env/q3-interiors/DATABASE_URL`)

```bash
psql "$(pass show env/q3-interiors/DATABASE_URL)" -c "select id, project, doc, target, x, y, body, created_at from public.doc_comments where status = 'open' order by created_at"
psql "$(pass show env/q3-interiors/DATABASE_URL)" -c "update public.doc_comments set status = 'picked_up', reply = 'Picked up: <what will happen>' where id = '<id>'"
```

Mark it `done` the same way once the change is live.
