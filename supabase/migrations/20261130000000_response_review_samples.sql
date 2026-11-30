-- Internal, anonymized review batches outlive the links used to open the desk.
create table public.response_review_samples (
  client_id text not null,
  sample_id text not null check (sample_id ~ '^[0-9a-f]{64}$'),
  business text not null,
  published bigint not null check (published > 0),
  cases jsonb not null check (jsonb_typeof(cases) = 'array' and jsonb_array_length(cases) = 20),
  decisions jsonb not null default '{}' check (jsonb_typeof(decisions) = 'object'),
  revision integer not null default 0 check (revision >= 0),
  primary key (client_id, sample_id)
);
alter table public.response_review_samples enable row level security;
revoke all on public.response_review_samples from public, anon, authenticated;
grant select, insert, update on public.response_review_samples to service_role;
