-- Additive read model. Lifetime balances, settlement, and existing API stay intact.
begin;

create table public.vcl_leaderboard_season_config (
  season_id text primary key check (season_id = '2026-27'),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  manual_points_from timestamptz not null,
  check (starts_at < ends_at),
  check (manual_points_from >= starts_at and manual_points_from <= ends_at)
);

-- Copy only the public fields needed to display the final standings.
create table public.vcl_leaderboard_2025_26_archive as
select player_id, player_slug, alias, points::bigint as points,
       current_team_id, current_team_name, current_team_slug, current_team_logo_url,
       championship_wins::bigint as championship_wins,
       contender_wins::bigint as contender_wins, academy_wins::bigint as academy_wins
from public.public_vcl_leaderboard_view
with no data;

alter table public.vcl_leaderboard_2025_26_archive
  add primary key (player_id),
  add check (championship_wins >= 0 and contender_wins >= 0 and academy_wins >= 0);

alter table public.vcl_leaderboard_season_config enable row level security;
alter table public.vcl_leaderboard_2025_26_archive enable row level security;
revoke all on public.vcl_leaderboard_season_config, public.vcl_leaderboard_2025_26_archive
  from public, anon, authenticated;

-- Tournament points follow the event start, even when settlement or a ledger
-- correction happens much later. Non-tournament entries have a separate cutover
-- so legacy imports keep their original standings regardless of posting date.
create view public.vcl_leaderboard_2026_27_totals as
with season as (
  select * from public.vcl_leaderboard_season_config where season_id = '2026-27'
),
season_tournaments as (
  select t.id, t.series_slug
  from public.tournaments t
  join season s on t.starts_at >= s.starts_at and t.starts_at < s.ends_at
  where t.status = 'completed' and t.settled_at is not null
),
season_points as (
  select tx.player_id, tx.points_delta
  from public.player_point_transactions tx
  join season_tournaments t on tx.source_ref = 'tournament:' || t.id::text
  where tx.source_type = 'tournament'
  union all
  select tx.player_id, tx.points_delta
  from public.player_point_transactions tx
  join season s on tx.created_at >= s.manual_points_from and tx.created_at < s.ends_at
  where tx.source_type is distinct from 'tournament'
),
metrics as (
  select player_id, sum(points_delta)::bigint as points,
         0::bigint as championship_wins, 0::bigint as contender_wins, 0::bigint as academy_wins
  from season_points
  group by player_id
  union all
  select r.player_id, 0::bigint,
         count(*) filter (where t.series_slug = 'championship'),
         count(*) filter (where t.series_slug = 'contender'),
         count(*) filter (where t.series_slug = 'academy')
  from public.tournament_player_results r
  join season_tournaments t on t.id = r.tournament_id
  where r.placement = 1 and t.series_slug in ('championship', 'contender', 'academy')
  group by r.player_id
)
select player_id, sum(points)::bigint as points,
       sum(championship_wins)::bigint as championship_wins,
       sum(contender_wins)::bigint as contender_wins, sum(academy_wins)::bigint as academy_wins
from metrics
group by player_id;

revoke all on public.vcl_leaderboard_2026_27_totals from public, anon, authenticated;

-- The owner reads the private aggregates. Only the public standings fields
-- below are granted; the ledger, source references and player results stay private.
create view public.public_vcl_season_leaderboard_view with (security_invoker = false) as
with standings as (
  select '2025-26'::text as season_id, a.*
  from public.vcl_leaderboard_2025_26_archive a
  union all
  select '2026-27', p.player_id, p.player_slug, p.alias, t.points,
         p.current_team_id, p.current_team_name, p.current_team_slug, p.current_team_logo_url,
         t.championship_wins, t.contender_wins, t.academy_wins
  from public.vcl_leaderboard_2026_27_totals t
  join public.public_vcl_leaderboard_view p on p.player_id = t.player_id
)
select row_number() over (
         partition by season_id
         order by points desc, championship_wins desc, contender_wins desc, academy_wins desc,
                  alias, player_id
       ) as leaderboard_rank,
       standings.*
from standings;

revoke all on public.public_vcl_season_leaderboard_view from public, anon, authenticated;
grant select on public.public_vcl_season_leaderboard_view to anon, authenticated;

notify pgrst, 'reload schema';
commit;
