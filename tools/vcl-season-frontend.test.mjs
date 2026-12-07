import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('season data query filters before paging and propagates database errors', async () => {
  const calls = [];
  let failure;
  const db = {
    from(view) {
      const query = {
        select() { return this; },
        eq(key, value) { calls.push([view, key, value]); return this; },
        order(key) { assert.equal(key, 'leaderboard_rank'); return this; },
        range(start, end) {
          calls.push([start, end]);
          if (failure) return { error: failure };
          return {
            data: start === 0
              ? Array.from({ length: 1000 }, (_, i) => ({ leaderboard_rank: i + 1, points: '7' }))
              : [{ leaderboard_rank: 1001, points: '6' }]
          };
        }
      };
      return query;
    }
  };
  const window = { vclSupabase: db, dispatchEvent() {} };
  vm.runInNewContext(read('assets/js/vclData.js'), { window, Event, console: { log() {} } });
  const result = await window.VCLData.getSeasonLeaderboard('2025-26');
  assert.equal(result.length, 1001);
  assert.equal(result.at(-1).rank, 1001);
  assert.equal(result.at(-1).points, 6);
  assert.deepEqual(calls, [
    ['public_vcl_season_leaderboard_view', 'season_id', '2025-26'], [0, 999],
    ['public_vcl_season_leaderboard_view', 'season_id', '2025-26'], [1000, 1999]
  ]);
  failure = new Error('offline');
  await assert.rejects(window.VCLData.getSeasonLeaderboard('2026-27'), /offline/);
});

test('default, history, rapid season changes, empty state and retry', async () => {
  function element() {
    return {
      value: '', innerHTML: '', textContent: '', events: {}, attributes: {},
      addEventListener(name, callback) { this.events[name] = callback; },
      setAttribute(name, value) { this.attributes[name] = value; },
      querySelectorAll() { return []; }
    };
  }
  const names = ['leaderboard-page', 'leaderboard-list', 'leaderboard-search', 'leaderboard-season',
    'top-player', 'top-player-meta', 'leaderboard-count', 'leaderboard-retry'];
  const nodes = Object.fromEntries(names.map((name) => [name, element()]));
  const list = nodes['leaderboard-list'];
  const select = nodes['leaderboard-season'];
  const pending = [];
  const data = {
    getSeasonLeaderboard(season) {
      return new Promise((resolve, reject) => pending.push({ season, resolve, reject }));
    },
    async getTeamIdentities() { return []; },
    async getPlayerAvatarMap() { return {}; }
  };
  const script = read('script.js');
  const start = script.indexOf('  const leaderboardPage = ');
  const end = script.indexOf('  /* =========================', start);
  vm.runInNewContext(script.slice(start, end), {
    $: (selector) => nodes[selector.slice(6, -1)],
    waitForVCLData: async () => data,
    escapeHTML: String,
    console: { error() {} }
  });
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  await tick();
  assert.equal(select.value, '2026-27');
  assert.equal(pending[0].season, '2026-27');

  select.value = '2025-26';
  select.events.change();
  await tick();
  pending[1].resolve([{ alias: 'Arkivspiller', player_slug: 'arkiv', rank: 1, points: 90 }]);
  await tick();
  pending[0].resolve([{ alias: 'Forsinket svar', rank: 1, points: 55 }]);
  await tick();
  assert.match(list.innerHTML, /Arkivspiller/);
  assert.doesNotMatch(list.innerHTML, /Forsinket svar/);
  assert.equal(nodes['top-player'].textContent, 'Arkivspiller');

  select.value = '2026-27';
  select.events.change();
  await tick();
  assert.equal(nodes['top-player'].textContent, '—');
  pending[2].reject(new Error('offline'));
  await tick();
  nodes['leaderboard-search'].events.input();
  assert.match(list.innerHTML, /Kunne ikke hente/);
  nodes['leaderboard-retry'].events.click();
  await tick();
  pending[3].resolve([]);
  await tick();
  assert.match(list.innerHTML, /Ingen spillere på ranglisten|ingen spillere på ranglisten/);
  assert.equal(list.attributes['aria-busy'], 'false');
  assert.equal(nodes['leaderboard-count'].textContent, '0');
});
