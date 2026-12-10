create table if not exists desk_state (
  id int primary key check (id = 1),
  rev int not null default 0,
  body jsonb not null default '{}'::jsonb
);

insert into desk_state (id, rev, body)
values (1, 0, '{}'::jsonb)
on conflict (id) do nothing;
