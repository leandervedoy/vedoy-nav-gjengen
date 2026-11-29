-- NAV-gjengen v1: one private, revisioned state document.
-- Apply only to NAV-gjengen's own database (or the designated Supabase project).
-- No existing forum tables are modified or removed.

create table if not exists public.nav_gjengen_state (
  id text primary key check (id = 'community'),
  version bigint not null default 0 check (version >= 0),
  data jsonb not null default '{}'::jsonb
    check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 16777216),
  updated_at timestamptz not null default now()
);

alter table public.nav_gjengen_state enable row level security;
revoke all on public.nav_gjengen_state from public;

insert into public.nav_gjengen_state (id, version, data)
values ('community', 0, '{}'::jsonb)
on conflict (id) do nothing;

create or replace function public.nav_gjengen_read_state()
returns jsonb
language sql
stable
security invoker
set search_path = pg_catalog, public
as $$
  select jsonb_build_object('version', version, 'data', data)
  from public.nav_gjengen_state
  where id = 'community';
$$;

create or replace function public.nav_gjengen_commit_state(expected_version bigint, next_data jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  committed_version bigint;
begin
  if expected_version < 0 or next_data is null or jsonb_typeof(next_data) <> 'object' then
    raise exception 'Invalid community state' using errcode = '22023';
  end if;

  update public.nav_gjengen_state
    set data = next_data, version = version + 1, updated_at = now()
    where id = 'community' and version = expected_version
    returning version into committed_version;

  if found then
    return jsonb_build_object('committed', true, 'version', committed_version);
  end if;

  return jsonb_build_object(
    'committed', false,
    'version', (select version from public.nav_gjengen_state where id = 'community')
  );
end;
$$;

revoke all on function public.nav_gjengen_read_state() from public;
revoke all on function public.nav_gjengen_commit_state(bigint, jsonb) from public;

-- The functions execute as the caller, never as the database owner.
-- Client roles receive no grants. Only server-side identities may access state.
do $$
declare
  server_role text;
  client_role text;
begin
  foreach client_role in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = client_role) then
      execute format('revoke all on public.nav_gjengen_state from %I', client_role);
      execute format('revoke all on function public.nav_gjengen_read_state() from %I', client_role);
      execute format('revoke all on function public.nav_gjengen_commit_state(bigint, jsonb) from %I', client_role);
    end if;
  end loop;

  foreach server_role in array array['nav_gjengen_app', 'service_role'] loop
    if exists (select 1 from pg_roles where rolname = server_role) then
      execute format('grant usage on schema public to %I', server_role);
      execute format('revoke all on public.nav_gjengen_state from %I', server_role);
      execute format('grant select, update on public.nav_gjengen_state to %I', server_role);
      execute format('grant execute on function public.nav_gjengen_read_state() to %I', server_role);
      execute format('grant execute on function public.nav_gjengen_commit_state(bigint, jsonb) to %I', server_role);
      if not exists (
        select 1 from pg_policies where schemaname = 'public'
          and tablename = 'nav_gjengen_state' and policyname = 'nav_server_' || server_role
      ) then
        execute format(
          'create policy %I on public.nav_gjengen_state to %I using (id = ''community'') with check (id = ''community'')',
          'nav_server_' || server_role, server_role
        );
      end if;
    end if;
  end loop;
end;
$$;

comment on table public.nav_gjengen_state is
  'Private NAV-gjengen state. Server-only. Atomic compare-and-swap prevents lost updates. Never expose through client credentials.';
