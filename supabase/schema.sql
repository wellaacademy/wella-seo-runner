-- Wella SEO Cloud: run once in Supabase > SQL Editor
create extension if not exists pgcrypto;

create table if not exists runs (
  id uuid primary key default gen_random_uuid(),
  site text not null,
  status text not null default 'running',      -- running | done | failed
  trigger text not null default 'cron',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  pages int not null default 0,
  issues int not null default 0,
  note text
);

create table if not exists queue (
  run_id uuid references runs(id) on delete cascade,
  url text not null,
  depth int not null default 0,
  state text not null default 'todo',          -- todo | doing | done
  claimed_at timestamptz,
  primary key (run_id, url)
);
create index if not exists queue_state on queue (run_id, state);

create table if not exists pages (
  run_id uuid references runs(id) on delete cascade,
  url text not null,
  status int,
  redirect_to text,
  ms int,
  title text, description text, canonical text,
  h1 int, words int, noindex boolean default false,
  imgs int, imgs_no_dims int, imgs_no_alt int,
  og boolean, schema_types jsonb default '[]',
  links jsonb default '[]',
  issues jsonb default '[]',
  score int,
  primary key (run_id, url)
);

create table if not exists site_checks (
  run_id uuid references runs(id) on delete cascade,
  id text not null, ok boolean, detail text,
  primary key (run_id, id)
);

create table if not exists psi (
  run_id uuid references runs(id) on delete cascade,
  strategy text not null, url text,
  performance int, seo int, accessibility int, best_practices int,
  lcp_ms int, cls numeric,
  primary key (run_id, strategy)
);

-- Atomically claim up to n URLs (safe if two workers run at once; re-claims stale 'doing' after 5 min)
create or replace function claim_urls(p_run uuid, p_n int)
returns table(url text, depth int) language sql as $$
  update queue q set state = 'doing', claimed_at = now()
  where (q.run_id, q.url) in (
    select s.run_id, s.url from queue s
    where s.run_id = p_run and (s.state = 'todo' or (s.state = 'doing' and s.claimed_at < now() - interval '5 minutes'))
    order by s.depth, s.url limit p_n for update skip locked)
  returning q.url, q.depth;
$$;

-- Lock everything down: only the Worker (service_role key) may read/write.
alter table runs enable row level security;
alter table queue enable row level security;
alter table pages enable row level security;
alter table site_checks enable row level security;
alter table psi enable row level security;


-- ===== Applied later (deployed state) =====
-- Access control without the service_role key: every request must carry header x-wella-token
-- equal to the secret stored in private.app_secret (k = 'worker_token'). Set that value yourself.
create schema if not exists private;
create table if not exists private.app_secret (k text primary key, v text not null);
-- insert into private.app_secret values ('worker_token', '<long random>');
create or replace function public.wella_ok() returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((current_setting('request.headers', true)::json ->> 'x-wella-token') = (select v from private.app_secret where k = 'worker_token'), false);
$$;
-- policy wella_all (for all, to anon/authenticated, using/with check wella_ok()) exists on runs, queue, pages, site_checks, psi, projects.

create table if not exists public.projects (id text primary key, name text not null, site text not null unique, created_at timestamptz not null default now());
insert into public.projects (id, name, site) values
 ('wella', 'Wella International', 'https://wellainternational.com'),
 ('gulf', 'Gulf Courses', 'https://gulfcourses.online'),
 ('hissatak', 'Hissatak', 'https://hissatak.online') on conflict do nothing;
create index if not exists runs_site_started on public.runs (site, started_at desc);
