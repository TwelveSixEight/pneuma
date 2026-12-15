-- The service role (the Worker's payments, the Polar webhook, the low-hours emails) had no table grants: this project
-- gives none by default, and the earlier migrations granted only to authenticated. It bypasses RLS but still needs
-- privileges, so every billing call failed with "permission denied for table members". It gets them on every table
-- and sequence in public, now and for tables added later. anon and authenticated are unchanged.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
