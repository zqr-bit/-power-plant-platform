create table if not exists milestone_plans (
  id text primary key,
  project text not null default '2×660MW 新建工程',
  unit text not null,
  sec text not null,
  version text not null,
  status text not null,
  nodes jsonb not null,
  submitted_name text not null default '',
  submitted_at timestamptz,
  approved_name text not null default '',
  approved_at timestamptz,
  created_at timestamptz not null default now()
);
