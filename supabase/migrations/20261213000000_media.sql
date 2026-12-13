-- The Media library: each church's pictures and videos (name, address, thumbnail, size, length), what
-- library/media.json holds on a laptop. Pictures are files in the "media" bucket; videos are in Cloudflare R2
-- (src/worker.js), too big for it. Signed-in members edit the list like their songs and slides.
alter table public.libraries add column if not exists media jsonb not null default '[]'::jsonb;
grant update (media) on public.libraries to authenticated;
