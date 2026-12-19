create table public.rk_usage (day date primary key, n int not null default 0);
alter table public.rk_usage enable row level security;
create function public.rk_take_search(daily_limit int) returns boolean
language sql security definer set search_path = '' as $$
  insert into public.rk_usage(day, n) values (current_date, 1)
  on conflict (day) do update set n = public.rk_usage.n + 1
  returning n <= daily_limit;
$$;
revoke execute on function public.rk_take_search(int) from public, anon, authenticated;
grant execute on function public.rk_take_search(int) to service_role;
