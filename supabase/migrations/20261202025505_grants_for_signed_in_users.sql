-- Already applied to the Pneuma project (2026-12-02). The earlier migrations add RLS policies but no table
-- grants, so signed-in users got "permission denied" on every table, while anon and authenticated still held
-- TRUNCATE (which skips RLS). RLS policies decide which rows; these grants decide which operations reach them.
revoke all on public.churches, public.members, public.libraries, public.sessions from anon, authenticated;

grant select on public.churches to authenticated;
grant update (name) on public.churches to authenticated;          -- not plan, display_key or created_by

grant select on public.members to authenticated;                   -- joining goes through create_church (and invites later)

grant select on public.libraries to authenticated;
grant update (profile, slides, songs, updated_at) on public.libraries to authenticated;

grant select, insert, update, delete on public.sessions to authenticated;
