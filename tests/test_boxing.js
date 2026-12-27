// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Carol and Josh (jhdrummer3).
// Tests for the game rules (www/boxing.js). Run: node tests/test_boxing.js
"use strict";
const assert = require("assert"), KO = require("../www/boxing.js");
let passed = 0;
function test(name, fn) { try { fn(); passed++; console.log("ok   " + name); } catch (e) { console.log("FAIL " + name + "\n" + e.stack); process.exitCode = 1; } }

test("a new career has opponents for every circuit, harder as you go", () => {
  const c = KO.newCareer("Test Kid", "orthodox", 5);
  assert.strictEqual(c.opponents.length, KO.CIRCUITS.reduce((n, ci) => n + ci.fights, 0));
  const avg = o => (o.power + o.speed + o.defense + o.chin) / 4;
  assert(avg(c.opponents[0]) < avg(c.opponents[c.opponents.length - 1]));
  assert.strictEqual(KO.nextOpponent(c), c.opponents[0]);
  assert(KO.profile(c).length === 5);
});
test("fights end the way boxing fights end, and good defense wins", () => {
  const out = { Rookie: [], Pro: [], Champion: [] };
  for (const lv of Object.keys(out)) for (let i = 0; i < 40; i++) {
    for (const skill of [0.9, 0.15]) {
      const c = KO.newCareer("Kid", "orthodox", 100 + i), opp = Object.assign({}, c.opponents[2], { quick: true });
      const f = KO.autoFight(c, opp, lv, 1000 + i * 7, skill);
      assert(f.over, "fight ended"); assert(["you", "them", "draw"].includes(f.result));
      out[lv].push({ skill, win: f.result === "you", how: f.how, rounds: f.round });
    }
  }
  for (const lv in out) {
    const good = out[lv].filter(x => x.skill > 0.5), poor = out[lv].filter(x => x.skill < 0.5);
    const gw = good.filter(x => x.win).length / good.length, pw = poor.filter(x => x.win).length / poor.length;
    const kos = out[lv].filter(x => /KO/.test(x.how)).length / out[lv].length, dec = out[lv].filter(x => /decision|draw/.test(x.how)).length / out[lv].length;
    console.log("     " + lv + ": good defense wins " + Math.round(gw * 100) + "%, poor defense wins " + Math.round(pw * 100) + "%, knockouts " + Math.round(kos * 100) + "%, decisions " + Math.round(dec * 100) + "%");
    assert(gw > pw + 0.2, lv + ": defense should matter");
    assert(kos > 0.05 && dec > 0.05, lv + ": both knockouts and decisions happen");
  }
});
test("a fight by hand: warning, slip, counter", () => {
  const c = KO.newCareer("Kid", "orthodox", 9), f = KO.newFight(c, c.opponents[0], { level: "Rookie", seed: 3 });
  KO.fightStart(f); f.phase = "prebell"; f.wait = 0; KO.fightTick(f, 0.01, false);
  assert.strictEqual(f.phase, "round");
  let ev = [];
  for (let i = 0; i < 400 && !f.attack; i++) ev = ev.concat(KO.fightTick(f, 0.02, false));
  assert(f.attack, "he throws a punch");
  assert(ev.some(e => /^cue_/.test(e.sound || "")), "a warning sound");
  assert(ev.some(e => e.who === "help"), "on Rookie, a spoken hint");
  const k = f.attack.kind, act = k === "jab" || k === "cross" ? "slipL" : k === "upper" ? "lean" : k === "body" ? "blockOn" : "duck";
  KO.fightKey(f, act);
  const hp = f.you.hp; while (f.attack) KO.fightTick(f, 0.02, false);
  if (act !== "blockOn") { assert.strictEqual(f.you.hp, hp, "dodged"); assert(f.t < f.you.counterUntil, "counter window open"); }
  const landedBefore = f.you.landed; KO.fightKey(f, "jab");
  assert(f.you.thrown >= 1); void landedBefore;
});
test("knocked down: press Space to beat the count", () => {
  const c = KO.newCareer("Kid", "orthodox", 9), f = KO.newFight(c, c.opponents[0], { level: "Pro", seed: 4 });
  KO.fightStart(f); f.phase = "prebell"; f.wait = 0; KO.fightTick(f, 0.01, false);
  f.you.hp = 1; f.attack = { kind: "cross", side: 0, at: f.t };
  KO.fightTick(f, 0.01, false);
  assert.strictEqual(f.phase, "down");
  for (let i = 0; i < 40; i++) { KO.fightKey(f, "space"); KO.fightTick(f, 0.1, false); if (f.phase !== "down") break; }
  assert.strictEqual(f.phase, "round", "back up");
  assert(f.you.hp > 10);
});
test("the career moves on after wins, with purses and belts", () => {
  const c = KO.newCareer("Kid", "orthodox", 11);
  for (let i = 0; i < 3; i++) {
    const f = KO.newFight(c, KO.nextOpponent(c), { level: "Rookie", seed: 50 + i }); KO.fightStart(f);
    f.phase = "round"; f.them.hp = 0; f.result = null;
    const ev = KO.fightKey(f, "status"); void ev;
    f.round = 1; f.over = false;
    // A knockout win.
    f.down = f.them; f.phase = "down"; f.count = 9; f.countNext = 0; f.them.s.chin = 0; f.them.kdTotal = 9;
    KO.fightTick(f, 0.01, false); KO.fightTick(f, 1.1, false);
    assert(f.over && f.result === "you", "won " + f.result);
  }
  assert.strictEqual(c.wins, 3); assert.strictEqual(c.kos, 3); assert.strictEqual(c.circuit, 1); assert(c.belts.length === 1 && c.money > 200);
});
test("gym drills: speed bag on the beat raises speed", () => {
  const c = KO.newCareer("Kid", "orthodox", 1), d = KO.newDrill(c, "speedbag", 2), before = c.speed;
  KO.drillStart(d); KO.drillKey(d, "space");
  while (!d.over) { const ev = KO.drillTick(d, 0.01, false); if (ev.some(e => e.sound === "bagtap")) { KO.drillTick(d, 0.03, false); KO.drillKey(d, "space"); } }
  assert(c.speed > before, "speed up"); assert.strictEqual(c.energy, 2);
});
test("gym drills: heavy bag, rope and mitts", () => {
  const c = KO.newCareer("Kid", "orthodox", 1);
  for (const id of ["heavybag", "rope", "mitts"]) {
    const d = KO.newDrill(c, id, 3); KO.drillStart(d); KO.drillKey(d, "space");
    let n = 0; while (!d.over && n++ < 10000) {
      const ev = KO.drillTick(d, 0.02, false);
      if (id === "heavybag" && d.wind && d.wind.t >= d.wind.len) KO.drillKey(d, "space");
      if (id === "rope" && ev.some(e => e.sound === "rope")) KO.drillKey(d, d.cueSide < 0 ? "slipL" : "slipR");
      if (id === "mitts" && d.call) KO.drillKey(d, d.call[1]);
    }
    assert(d.over && /percent/.test(d.summary), id); assert(!/^No gain/.test(d.summary.split(". ")[1]), id + ": " + d.summary);
  }
});
test("the shop and rest", () => {
  const c = KO.newCareer("Kid", "orthodox", 1); c.money = 500;
  assert.strictEqual(KO.buy(c, "gloves"), ""); assert.strictEqual(c.power, 46); assert.strictEqual(c.money, 100);
  assert(/costs/.test(KO.buy(c, "shoes"))); assert(/already/.test(KO.buy(c, "gloves")));
  c.energy = 0; KO.rest(c); assert.strictEqual(c.energy, 3);
});
test("buttons keep their number and place", () => {
  const c = KO.newCareer("Kid", "orthodox", 1), f = KO.newFight(c, c.opponents[0], {});
  const n = KO.fightButtons(f).length; f.phase = "down"; assert.strictEqual(KO.fightButtons(f).length, n);
});
test("the tutorial: every step waits for the right key, and the practice counts", () => {
  const c = KO.newCareer("Kid", "orthodox", 1), x = KO.newTutorial(c);
  let ev = KO.tutorialStart(x); assert(/Welcome to the gym/.test(ev[0].say));
  const answer = { jab: "jab", cross: "cross", hook: "hook", upper: "upper", body: "body" };
  let guard = 0, wrongSeen = false;
  while (!x.over && guard++ < 20000) {
    ev = KO.tutorialTick(x, 0.05, false);
    if (x.phase === "wait") {
      const s = KO.TUTORIAL[x.step];
      if (!wrongSeen && s.wrong) { const w = KO.tutorialKey(x, "jab"); wrongSeen = w.some(e => e.say === s.wrong); }
      for (let i = 0; i < (s.times || 1); i++) KO.tutorialKey(x, s.want[0]);
      if (s.then) KO.tutorialKey(x, s.then[0]);
    }
    if (x.phase === "practice" && x.practice.att && !x.practice.att.done && x.practice.att.at - x.t < 0.5) {
      const k = x.practice.att.kind; KO.tutorialKey(x, k === "jab" || k === "cross" ? "slipL" : k === "upper" ? "lean" : k === "body" ? "blockOn" : "duck");
    }
  }
  assert(x.over && c.tutorial === true, "finished"); assert(wrongSeen, "a wrong key gets a hint"); assert.strictEqual(x.good, 6, "made him miss all six");
});
console.log(passed + " tests passed" + (process.exitCode ? ", some FAILED" : ""));
