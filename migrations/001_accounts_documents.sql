create table if not exists accounts (
  id text primary key,
  username text not null unique,
  password_hash text not null,
  display_name text not null,
  role_id text not null,
  is_admin boolean not null default false,
  disabled boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists sessions (
  token text primary key,
  account_id text not null references accounts (id),
  expires_at timestamptz not null
);

create index if not exists sessions_account_idx on sessions (account_id);

create table if not exists documents (
  id text primary key,
  account_id text,
  role_id text,
  ord int not null default 0,
  body jsonb not null,
  updated_at timestamptz not null default now()
);

create index if not exists documents_account_idx on documents (account_id);

create table if not exists app_state (
  id int primary key check (id = 1),
  clock_ms bigint not null,
  seq int not null,
  rev int not null default 0,
  notices jsonb not null default '[]'::jsonb
);

insert into app_state (id, clock_ms, seq, rev, notices)
values (1, 0, 100, 0, '[]'::jsonb)
on conflict (id) do nothing;
