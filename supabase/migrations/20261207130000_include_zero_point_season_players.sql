-- Keep the archived standings and expose every public player in the active season.
begin;

create or replace view public.public_vcl_season_leaderboard_view
with (security_invoker = false) as
with standings as (
  select '2025-26'::text as season_id, a.*
  from public.vcl_leaderboard_2025_26_archive a
  union all
  select '2026-27', p.player_id, p.player_slug, p.alias, coalesce(t.points, 0),
         p.current_team_id, p.current_team_name, p.current_team_slug, p.current_team_logo_url,
         coalesce(t.championship_wins, 0), coalesce(t.contender_wins, 0), coalesce(t.academy_wins, 0)
  from public.public_vcl_leaderboard_view p
  cross join public.vcl_leaderboard_season_config s
  left join public.vcl_leaderboard_2026_27_totals t on t.player_id = p.player_id
  where s.season_id = '2026-27'
)
select row_number() over (
         partition by season_id
         order by points desc,
                  case when season_id = '2025-26' then championship_wins end desc,
                  case when season_id = '2025-26' then contender_wins end desc,
                  case when season_id = '2025-26' then academy_wins end desc,
                  case when season_id = '2025-26' then alias end,
                  case when season_id = '2026-27' then lower(alias) end,
                  player_id
       ) as leaderboard_rank,
       standings.*
from standings;

notify pgrst, 'reload schema';
commit;
