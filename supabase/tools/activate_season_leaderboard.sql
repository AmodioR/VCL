-- Run as postgres after reviewing the season audit and confirming the cutoffs.
-- Replace the three NULL values below with explicitly approved timestamptz values.
-- The primary key prevents a repeat run from overwriting the final 25/26 archive.
begin isolation level repeatable read;

insert into public.vcl_leaderboard_season_config
  (season_id, starts_at, ends_at, manual_points_from)
values ('2026-27',
        null, -- First instant of 26/27 (inclusive)
        null, -- First instant after 26/27 (exclusive)
        null  -- First 26/27 non-tournament ledger posting (inclusive)
);

insert into public.vcl_leaderboard_2025_26_archive (
  player_id, player_slug, alias, points, current_team_id, current_team_name, current_team_slug,
  current_team_logo_url, championship_wins, contender_wins, academy_wins
)
select p.player_id, p.player_slug, p.alias, stats.points,
       p.current_team_id, p.current_team_name, p.current_team_slug, p.current_team_logo_url,
       stats.championship_wins, stats.contender_wins, stats.academy_wins
from public.public_vcl_leaderboard_view p
left join public.vcl_leaderboard_2026_27_totals t on t.player_id = p.player_id
cross join lateral (
  select coalesce(p.points, 0) - coalesce(t.points, 0) as points,
         coalesce(p.championship_wins, 0) - coalesce(t.championship_wins, 0) as championship_wins,
         coalesce(p.contender_wins, 0) - coalesce(t.contender_wins, 0) as contender_wins,
         coalesce(p.academy_wins, 0) - coalesce(t.academy_wins, 0) as academy_wins
) stats
where stats.points <> 0 or stats.championship_wins <> 0
   or stats.contender_wins <> 0 or stats.academy_wins <> 0;

select season_id, count(*) as players, sum(points) as points,
       sum(championship_wins + contender_wins + academy_wins) as wins
from public.public_vcl_season_leaderboard_view
group by season_id
order by season_id;

commit;
