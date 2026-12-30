-- What a Supabase project has before anybody runs anything: roles, auth, grants.
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then
    create role anon nologin noinherit;
    create role authenticated nologin noinherit;
    create role service_role nologin noinherit bypassrls;
    create role authenticator login noinherit password 'x';
    grant anon, authenticated, service_role to authenticator;
  end if;
end $$;
-- Supabase's own limits by role
alter role anon set statement_timeout='3s';
alter role authenticated set statement_timeout='8s';
alter role authenticator set statement_timeout='8s';
create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;
create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text);
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(coalesce(current_setting('request.jwt.claim.sub',true), current_setting('request.jwt.claims',true)::jsonb->>'sub'),'')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select nullif(coalesce(current_setting('request.jwt.claim.role',true), current_setting('request.jwt.claims',true)::jsonb->>'role'),'') $$;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
