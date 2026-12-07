import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { PGlite } = require(process.env.VCL_PGLITE_MODULE || '@electric-sql/pglite');
const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('season migration keeps legacy data and freezes a reconciled archive', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create table players (
        id int primary key, alias text, team_name text, points int,
        championship_wins int, contender_wins int, academy_wins int
      );
      insert into players values
        (1, 'Zulu', 'Earlier team', 125, 1, 1, 0),
        (2, 'Bravo', null, 50, 0, 0, 1),
        (3, 'Charlie', null, 0, 0, 0, 0);
      create view public_vcl_leaderboard_view as
        select id as player_id, lower(alias) as player_slug, alias, points,
               null::uuid as current_team_id, team_name as current_team_name,
               null::text as current_team_slug, null::text as current_team_logo_url,
               championship_wins, contender_wins, academy_wins
        from players;
      create table tournaments (
        id uuid primary key, slug text, starts_at timestamptz, settled_at timestamptz,
        status text, series_slug text
      );
      insert into tournaments values
        ('00000000-0000-0000-0000-000000000001', 'before', '2026-08-31 21:59Z', '2026-09-10', 'completed', 'championship'),
        ('00000000-0000-0000-0000-000000000002', 'in-season', '2026-08-31 22:00Z', '2027-10-01', 'completed', 'contender'),
        ('00000000-0000-0000-0000-000000000003', 'after', '2027-08-31 22:00Z', '2027-10-01', 'completed', 'academy'),
        ('00000000-0000-0000-0000-000000000004', 'unsettled', '2026-10-01', null, 'open', 'academy');
      create table player_point_transactions (
        player_id int, points_delta int, source_type text, source_ref text, created_at timestamptz
      );
      insert into player_point_transactions values
        (1, 70, 'tournament', 'tournament:00000000-0000-0000-0000-000000000001', '2026-09-10'),
        (1, 30, 'tournament', 'tournament:00000000-0000-0000-0000-000000000002', '2027-10-01'),
        (1, 30, 'import', null, '2026-09-10'),
        (1, -5, 'manual', null, '2026-10-01');
      create table tournament_player_results (player_id int, tournament_id uuid, placement int);
      insert into tournament_player_results
      select 1, id, 1 from tournaments where slug <> 'after';
    `);
    const standings = () => db.query(`
      select season_id, player_id, leaderboard_rank, points, current_team_name,
             championship_wins, contender_wins, academy_wins
      from public_vcl_season_leaderboard_view
      order by season_id, leaderboard_rank
    `);
    await db.exec(read('supabase/tools/season_leaderboard_audit.sql'));
    await db.exec(read('supabase/migrations/20261207120000_season_leaderboard.sql'));
    assert.deepEqual((await standings()).rows, []);
    const activation = read('supabase/tools/activate_season_leaderboard.sql');
    await db.exec(activation.replace(/commit;\s*$/i, 'rollback;'));
    assert.deepEqual((await standings()).rows, []);
    const configured = activation.replace(
      "transaction_timestamp(), 'infinity', transaction_timestamp()",
      "'2026-09-01 00:00+02', '2027-09-01 00:00+02', '2026-10-01 00:00Z'"
    );
    assert.notEqual(configured, activation);
    await db.exec(configured);
    await db.exec(read('supabase/migrations/20261207130000_include_zero_point_season_players.sql'));
    const original = [
      { season_id: '2025-26', player_id: 1, leaderboard_rank: 1, points: 100, current_team_name: 'Earlier team', championship_wins: 1, contender_wins: 0, academy_wins: 0 },
      { season_id: '2025-26', player_id: 2, leaderboard_rank: 2, points: 50, current_team_name: null, championship_wins: 0, contender_wins: 0, academy_wins: 1 },
      { season_id: '2026-27', player_id: 1, leaderboard_rank: 1, points: 25, current_team_name: 'Earlier team', championship_wins: 0, contender_wins: 1, academy_wins: 0 },
      { season_id: '2026-27', player_id: 2, leaderboard_rank: 2, points: 0, current_team_name: null, championship_wins: 0, contender_wins: 0, academy_wins: 0 },
      { season_id: '2026-27', player_id: 3, leaderboard_rank: 3, points: 0, current_team_name: null, championship_wins: 0, contender_wins: 0, academy_wins: 0 }
    ];
    for (const role of ['anon', 'authenticated']) {
      await db.exec('set role ' + role);
      assert.deepEqual((await standings()).rows, original);
      for (const relation of ['vcl_leaderboard_season_config', 'vcl_leaderboard_2025_26_archive', 'vcl_leaderboard_2026_27_totals', 'player_point_transactions']) {
        await assert.rejects(db.query('select * from ' + relation), /permission denied/);
      }
      await db.exec('reset role');
    }

    assert.equal((await db.query('select points from players where id = 1')).rows[0].points, 125);
    await db.exec(`
      update players set team_name = 'Later team' where id = 1;
      insert into player_point_transactions values
        (2, 25, 'manual', null, '2026-12-01'),
        (1, 10, 'tournament', 'tournament:unmatched', '2026-10-01'),
        (1, 10, 'tournament', 'tournament:00000000-0000-0000-0000-000000000003', '2027-10-01'),
        (1, 10, 'tournament', 'tournament:00000000-0000-0000-0000-000000000004', '2026-11-01'),
        (3, 10, 'manual', null, '2027-08-31 22:00Z');
    `);
    await assert.rejects(db.exec(configured), /duplicate key/);
    await db.exec('rollback');
    assert.deepEqual((await standings()).rows, [
      ...original.slice(0, 2),
      { ...original[3], leaderboard_rank: 1, points: 25 },
      { ...original[2], leaderboard_rank: 2, current_team_name: 'Later team' },
      original[4]
    ]);
  } finally {
    await db.close();
  }
});
