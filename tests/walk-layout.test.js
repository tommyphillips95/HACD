// Hall layout options in the walkthrough: a raised access floor, CRAH units
// on the hall floor, and immersion tanks swapped in for the racks. Each one
// is a picture of a choice, so it has to be buildable, walkable and honest
// about what it holds, and none of it may touch the run.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadHACD, scenarios } = require("./load.js");

const H = loadHACD({ fixedClock: true });
const run = (s) => H.evaluate(H.clone(s), H.clone(H.DEMO_PROV));
const snapshot = (x) => JSON.parse(JSON.stringify(x));
const C = (k) => H.WALK.CONVENTIONS[k].value;
const RADIUS = 0.32;   // the player's collision radius in js/walk.js
const EPS = 1e-6;

const LAYOUTS = [];
for (const floor of H.WALK.LAYOUTS.floor) for (const cooling of H.WALK.LAYOUTS.cooling) LAYOUTS.push({ floor, cooling });

// The walking surface on a grid, filled from the model's floors and ramps.
function groundGrid(m, cell) {
  const b = m.bounds;
  const nx = Math.ceil((b.x1 - b.x0) / cell) + 1, nz = Math.ceil((b.z1 - b.z0) / cell) + 1;
  const g = new Float32Array(nx * nz);
  const each = (r, fn) => {
    const i0 = Math.max(0, Math.ceil((r.x0 - b.x0) / cell)), i1 = Math.min(nx - 1, Math.floor((r.x1 - b.x0) / cell));
    const k0 = Math.max(0, Math.ceil((r.z0 - b.z0) / cell)), k1 = Math.min(nz - 1, Math.floor((r.z1 - b.z0) / cell));
    for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) fn(k * nx + i, b.x0 + i * cell);
  };
  for (const f of m.floors) each(f, (c) => { g[c] = Math.max(g[c], f.y); });
  for (const r of m.ramps) each(r, (c, x) => { g[c] = Math.max(g[c], r.y0 + (r.y1 - r.y0) * (x - r.x0) / (r.x1 - r.x0)); });
  return { g, nx, nz };
}

for (const { id, scenario } of scenarios(H)) {
  const feas = run(scenario);

  for (const lay of LAYOUTS) {
    const tag = `${id} ${lay.floor} + ${lay.cooling}`;
    const m = H.WALK.build(feas, null, lay);
    const cols = H.WALK.colliders(m);

    test(`${tag}: no spawn point starts inside equipment, a wall or a guard`, () => {
      for (const s of m.spawns) {
        if (s.fly) continue;
        const gy = H.WALK.groundAt(m, s.x, s.z);
        assert.ok(Math.abs(s.y - (gy + 1.7)) < 1e-6, `${s.id} stands at eye height over its floor`);
        for (const c of cols) {
          const inside = s.x > c.x0 - RADIUS && s.x < c.x1 + RADIUS && s.z > c.z0 - RADIUS && s.z < c.z1 + RADIUS && c.y0 < gy + 1.8 && c.y1 > gy + 0.3;
          assert.ok(!inside, `${s.id} starts inside a ${c.kind}`);
        }
      }
    });

    test(`${tag}: every room can be walked to from the front door, and only up a ramp`, () => {
      const cell = 0.25, b = m.bounds;
      const { g, nx, nz } = groundGrid(m, cell);
      const blocked = new Uint8Array(nx * nz);
      for (const c of cols) {
        const gy = H.WALK.groundAt(m, (c.x0 + c.x1) / 2, (c.z0 + c.z1) / 2);
        if (c.y0 >= gy + 1.8 || c.y1 <= gy + 0.3) continue;
        const i0 = Math.max(0, Math.floor((c.x0 - RADIUS - b.x0) / cell)), i1 = Math.min(nx - 1, Math.ceil((c.x1 + RADIUS - b.x0) / cell));
        const k0 = Math.max(0, Math.floor((c.z0 - RADIUS - b.z0) / cell)), k1 = Math.min(nz - 1, Math.ceil((c.z1 + RADIUS - b.z0) / cell));
        for (let k = k0; k <= k1; k++) blocked.fill(1, k * nx + i0, k * nx + i1 + 1);
      }
      const idx = (x, z) => Math.round((z - b.z0) / cell) * nx + Math.round((x - b.x0) / cell);
      const start = m.spawns.find((s) => s.id === m.start);
      const seen = new Uint8Array(nx * nz), q = new Int32Array(nx * nz);
      let head = 0, tail = 0;
      q[tail++] = idx(start.x, start.z); seen[q[0]] = 1;
      while (head < tail) {
        const c = q[head++], i = c % nx;
        const nb = [i > 0 ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, c - nx, c + nx];
        // No step taller than a kerb: the access floor is reached up a ramp or not at all.
        for (const v of nb) if (v >= 0 && v < nx * nz && !seen[v] && !blocked[v] && Math.abs(g[v] - g[c]) <= 0.2) { seen[v] = 1; q[tail++] = v; }
      }
      for (const s of m.spawns) {
        if (s.fly) continue;
        assert.ok(seen[idx(s.x, s.z)], `${s.id} cannot be reached on foot from ${m.start}`);
      }
    });

    test(`${tag}: the same run builds the same walkthrough, and the run is left alone`, () => {
      const before = snapshot(feas);
      assert.deepEqual(snapshot(H.WALK.build(feas, null, lay)), snapshot(H.WALK.build(run(scenario), null, lay)));
      assert.deepEqual(snapshot(feas), before);
    });

    test(`${tag}: equipment never overlaps, and detail parts add nothing solid`, () => {
      const kit = m.boxes.filter((x) => ["rack", "tank", "crah", "pdu", "cdu", "column", "fanwall"].includes(x.kind));
      const ov = (a, c) => a.x - a.w / 2 < c.x + c.w / 2 - EPS && c.x - c.w / 2 < a.x + a.w / 2 - EPS &&
        a.z - a.d / 2 < c.z + c.d / 2 - EPS && c.z - c.d / 2 < a.z + a.d / 2 - EPS;
      const byCell = new Map();
      for (const a of kit) {
        const k = Math.floor(a.x / 10) + ":" + Math.floor(a.z / 10);
        for (const dk of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
          const k2 = (Math.floor(a.x / 10) + dk[0]) + ":" + (Math.floor(a.z / 10) + dk[1]);
          for (const c of byCell.get(k2) || []) assert.ok(!ov(a, c), `${a.kind} at ${a.x},${a.z} overlaps ${c.kind} at ${c.x},${c.z}`);
        }
        if (!byCell.has(k)) byCell.set(k, []);
        byCell.get(k).push(a);
      }
      assert.ok(H.WALK.details(m).every((p) => !p.solid));
    });
  }

  test(`${id}: no layout given is the slab and fan wall it always was`, () => {
    assert.deepEqual(snapshot(H.WALK.build(feas)), snapshot(H.WALK.build(feas, null, { floor: "slab", cooling: "fanwall" })));
    assert.deepEqual(snapshot(H.WALK.build(feas, null, { floor: "marble", cooling: "magic" }).layout), { floor: "slab", cooling: "fanwall" });
  });

  test(`${id}: raised floor puts the halls on the access floor and the rows on the tile grid`, () => {
    const m = H.WALK.build(feas, null, { floor: "raised", cooling: "crah" });
    const fl = C("raised_floor_m"), tile = C("floor_tile_m");
    const hall = m.zones.find((z) => z.kind === "data_hall");
    const corridor = m.zones.find((z) => z.kind === "corridor");
    const el = m.zones.find((z) => z.kind === "electrical");
    assert.equal(H.WALK.groundAt(m, (hall.x0 + hall.x1) / 2, (hall.z0 + hall.z1) / 2), fl);
    assert.equal(H.WALK.groundAt(m, corridor.x0 + 1, corridor.z1 - 0.3), 0);
    if (el) assert.equal(H.WALK.groundAt(m, (el.x0 + el.x1) / 2, (el.z0 + el.z1) / 2), 0);
    const racks = m.boxes.filter((b) => b.kind === "rack");
    assert.ok(racks.length > 0);
    for (const r of racks) {
      assert.ok(Math.abs(r.y - r.h / 2 - fl) < 1e-6, "rack stands on the access floor");
      const west = r.x - r.w / 2, south = r.z - r.d / 2;
      assert.ok(Math.abs(west / tile - Math.round(west / tile)) < 1e-3 && Math.abs(south / tile - Math.round(south / tile)) < 1e-3, "rack on the tile grid");
    }
    // Every rack front faces a perforated tile.
    const perf = m.boxes.filter((b) => b.kind === "perf_tile");
    for (const r of racks) {
      const fx = r.rot === 3 ? r.x - r.w / 2 - tile / 2 : r.x + r.w / 2 + tile / 2;
      assert.ok(perf.some((p) => Math.abs(p.x - fx) < 0.31 && r.z > p.z - p.d / 2 - EPS && r.z < p.z + p.d / 2 + EPS), "perforated tile in front of a rack");
    }
    // Ramps rise no steeper than 1:12 and meet the access floor.
    for (const r of m.ramps) {
      assert.ok((r.y0 - r.y1) / (r.x1 - r.x0) <= C("ramp_slope") + 1e-3);
      assert.equal(r.y0, fl); assert.equal(r.y1, 0);
    }
    assert.equal(m.ramps.length, m.zones.filter((z) => z.kind === "data_hall").length);
  });

  test(`${id}: CRAHs carry the air-side heat, N+1 per hall, and replace the fan wall`, () => {
    const m = H.WALK.build(feas, null, { floor: "raised", cooling: "crah" });
    const halls = m.zones.filter((z) => z.kind === "data_hall");
    const roomKw = feas.site.demand.target_mw * 1000 / halls.length;
    const air = roomKw * (m.liquid ? 1 - C("liquid_capture_frac") : 1);
    const need = Math.ceil(air / C("crah_kw")) + 1;
    for (const z of halls) {
      const units = m.boxes.filter((b) => b.kind === "crah" && b.room === z.id);
      assert.equal(units.length, Math.min(need, z.crah));
      assert.equal(z.crah, need, `${z.id} fits all ${need} CRAHs`);
      for (const u of units) assert.ok(u.x > z.x0 && u.x < z.x1 && u.z > z.z0 && u.z < z.z1, "CRAH inside its hall");
    }
    assert.equal(m.counts.crah.value, need * halls.length);
    assert.equal(m.boxes.filter((b) => b.kind === "fanwall").length, 0);
  });

  test(`${id}: immersion swaps every rack for tanks sized to the hall's IT load`, () => {
    const m = H.WALK.build(feas, null, { floor: "raised", cooling: "immersion" });
    assert.deepEqual(snapshot(m.layout), { floor: "slab", cooling: "immersion" }, "tanks sit on the slab");
    assert.equal(m.boxes.filter((b) => b.kind === "rack").length, 0);
    const halls = m.zones.filter((z) => z.kind === "data_hall");
    const per = Math.ceil(feas.site.demand.target_mw * 1000 / halls.length / C("tank_kw"));
    for (const z of halls) {
      const tanks = m.boxes.filter((b) => b.kind === "tank" && b.room === z.id);
      assert.equal(tanks.length, per);
      assert.equal(z.tanks, per);
      for (const t of tanks) assert.ok(t.x - t.w / 2 > z.x0 && t.x + t.w / 2 < z.x1 && t.z - t.d / 2 > z.z0 && t.z + t.d / 2 < z.z1, "tank inside its hall");
    }
    assert.equal(m.counts.tanks.value, per * halls.length);
    assert.ok(m.boxes.some((b) => b.kind === "tank" && b.open), "some lids are open");
    assert.ok(m.boxes.some((b) => b.kind === "hoist_beam"), "a server lift over the aisles");
  });
}

test("details sit on whatever floor the equipment stands on", () => {
  const m = H.WALK.build(run(H.DEMO), null, { floor: "raised", cooling: "crah" });
  const fl = C("raised_floor_m");
  const shadows = H.WALK.details(m).filter((p) => p.kind === "d_shadow_strip" || p.kind === "d_shadow_soft");
  const hall = m.zones.find((z) => z.kind === "data_hall");
  const inHall = shadows.filter((p) => p.x > hall.x0 && p.x < hall.x1 && p.z > hall.z0 && p.z < hall.z1);
  assert.ok(inHall.length > 100);
  for (const p of inHall) assert.ok(Math.abs(p.y - fl - 0.012) < 1e-3, "shadow on the access floor");
});
