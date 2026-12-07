-- Read-only. Review with a role that can see the full ledger and tournament list.
select id, slug, starts_at, settled_at, status, series_slug
from public.tournaments
order by starts_at nulls first, id;

-- Check which non-tournament postings are legacy vs. 26/27 before picking the cutoff.
select source_type, created_at::date as posting_date, count(*) as transactions,
       sum(points_delta) as points
from public.player_point_transactions
where source_type is distinct from 'tournament'
group by source_type, created_at::date
order by posting_date, source_type;

-- These cannot be assigned by tournament start. Resolve any belonging to 26/27
-- before freezing the archive.
select tx.source_ref, count(*) as transactions, sum(tx.points_delta) as points
from public.player_point_transactions tx
left join public.tournaments t on tx.source_ref = 'tournament:' || t.id::text
where tx.source_type = 'tournament' and (t.starts_at is null or t.settled_at is null or t.status <> 'completed')
group by tx.source_ref
order by tx.source_ref;

-- Imported wins and other lifetime counters are captured in the archive residual.
select count(*) as players, sum(points) as points,
       sum(championship_wins) as championship_wins, sum(contender_wins) as contender_wins,
       sum(academy_wins) as academy_wins
from public.public_vcl_leaderboard_view;
