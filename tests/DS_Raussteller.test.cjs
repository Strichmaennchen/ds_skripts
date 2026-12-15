const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../produktiv/Auto_Raussteller.user.js'), 'utf8');
const section = (start, end) => source.slice(
  source.indexOf(`  function ${start}(`),
  source.indexOf(`  function ${end}(`)
);

function createPlanner(incomings, planned = {}, now = 0, frontbuffer = 5) {
  const data = {
    config: JSON.stringify({ frontbuffer }),
    incs: JSON.stringify(incomings),
    planned_atts: JSON.stringify(planned),
  };
  const clock = class extends Date {
    static now() { return now; }
  };
  const context = vm.createContext({
    Date: clock,
    getServerNow: () => now,
    storageGet: key => data[key],
    storageSet: (key, value) => { data[key] = value; },
    add_log: () => {},
  });
  vm.runInContext(
    section('deleteOldIncs', 'getAttackSchedule') +
    section('getAttackSchedule', 'updatePlannedAttack') +
    section('planAtts', 'nearestTarget'),
    context
  );
  return {
    context,
    attacks: village => JSON.parse(data.planned_atts)[village] || [],
  };
}

function incoming(seconds, village = 42) {
  return { village_id: village, timestamp: 1000000 + seconds * 1000, koords: { x: 500, y: 500 } };
}

test('wendet die ausgewählte Truppenvorlage an und meldet fehlende Vorlagen', () => {
  let selected;
  let error;
  const context = vm.createContext({
    TroopTemplates: { useTemplate: id => { selected = id; } },
    UI: { ErrorMessage: message => { error = message; } },
  });
  vm.runInContext(section('applyTroopSelection', 'onOverview'), context);
  assert.equal(context.applyTroopSelection('Deff#42'), true);
  assert.equal(selected, '42');
  assert.equal(context.applyTroopSelection('ungültig'), false);
  assert.match(error, /Truppenvorlage/);
});

test('wählt ohne Truppenvorlage alle verfügbaren Einheiten aus', () => {
  const units = [{ available: '42' }, { available: '17' }];
  const context = vm.createContext({
    $: value => typeof value === 'string'
      ? { each: callback => units.forEach(unit => callback.call(unit)) }
      : { attr: () => value.available, val: count => { value.selected = count; } },
  });
  vm.runInContext(section('applyTroopSelection', 'onOverview'), context);
  assert.equal(context.applyTroopSelection(''), true);
  assert.deepEqual(units.map(unit => unit.selected), ['42', '17']);
});

test('berechnet das Beispiel mit drei Angriffen und einem separaten Paket', () => {
  const planner = createPlanner({ 1: incoming(0), 2: incoming(4), 3: incoming(9), 4: incoming(28) });
  planner.context.planAtts();
  const attacks = planner.attacks(42);
  assert.deepEqual(attacks.map(attack => attack.inc_id), [['1', '2', '3'], ['4']]);
  const schedule = planner.context.getAttackSchedule(attacks[0], { frontbuffer: 5 });
  assert.equal(schedule.launchAt, 995000);
  assert.equal(schedule.cancelAt, 1003000);
  assert.equal(schedule.returnAt, 1011000);
});

test('trennt Pakete erst bei fünf Sekunden zusätzlichem Abstand zur Rückkehr', () => {
  const overlapping = createPlanner({ 1: incoming(0), 2: incoming(10) });
  overlapping.context.planAtts();
  assert.equal(overlapping.attacks(42).length, 1);
  const boundary = createPlanner({ 1: incoming(0), 2: incoming(11) });
  boundary.context.planAtts();
  assert.equal(boundary.attacks(42).length, 2);
});

test('berücksichtigt verschiedene Angstsekunden an der exakten Paketgrenze', () => {
  for (let frontbuffer = 1; frontbuffer <= 10; frontbuffer++) {
    const first = createPlanner({ 1: incoming(0) }, {}, 0, frontbuffer);
    first.context.planAtts();
    const firstSchedule = first.context.getAttackSchedule(first.attacks(42)[0], { frontbuffer });
    assert.ok(firstSchedule.returnAt >= 1001000);
    const boundarySeconds = (firstSchedule.returnAt - 1000000) / 1000 + frontbuffer + 5;
    const overlapping = createPlanner({ 1: incoming(0), 2: incoming(boundarySeconds - 1) }, {}, 0, frontbuffer);
    overlapping.context.planAtts();
    assert.equal(overlapping.attacks(42).length, 1);
    const boundary = createPlanner({ 1: incoming(0), 2: incoming(boundarySeconds) }, {}, 0, frontbuffer);
    boundary.context.planAtts();
    assert.equal(boundary.attacks(42).length, 2);
  }
});

test('verlängert laufende Pakete und behält sie nach dem ersten Angriff', () => {
  const planner = createPlanner(
    { 1: incoming(0), 2: incoming(9) },
    { 42: [{ start: 1000000, end: 1000000, launchAt: 995000, inc_id: ['1'], flag: 'submitted', runId: 'run' }] },
    1001000
  );
  planner.context.planAtts();
  planner.context.deleteOldIncs();
  const attacks = planner.attacks(42);
  assert.equal(attacks.length, 1);
  assert.deepEqual(attacks[0].inc_id, ['1', '2']);
  assert.equal(attacks[0].end, 1009000);
  assert.equal(planner.context.getAttackSchedule(attacks[0], { frontbuffer: 5 }).cancelAt, 1003000);
});

test('fasst ein bereits vorbereitetes Paket bei geändertem Abschickzeitpunkt zusammen', () => {
  const planner = createPlanner({}, { 42: [
    { start: 1000000, end: 1000000, sentAt: 994000, inc_id: ['1'], flag: 'submitted', runId: 'first' },
    { start: 1011000, end: 1011000, launchAt: 1006000, inc_id: ['2'], flag: 'preparing', runId: 'second' },
  ] });
  planner.context.planAtts();
  const attacks = planner.attacks(42);
  assert.equal(attacks.length, 1);
  assert.deepEqual(attacks[0].inc_id, ['1', '2']);
  assert.equal(attacks[0].runId, 'first');
});

test('berücksichtigt den Abbruchzeitpunkt statt der Zielmarschdauer', () => {
  const planner = createPlanner({});
  const schedule = planner.context.getAttackSchedule({
    start: 1000000, end: 1009000, sentAt: 995000, canceledAt: 1003000, durationMs: 3600000,
  }, { frontbuffer: 5 });
  assert.equal(schedule.returnAt, 1011000);
});

test('berechnet den Abschickzeitpunkt aus den Daten der Befehlsseite', () => {
  const context = vm.createContext({ Date });
  vm.runInContext(section('parseCommandSentAt', 'onInfoCommand'), context);
  const now = Date.UTC(2026, 11, 15, 16, 17, 56, 685);
  assert.equal(context.parseCommandSentAt('15.12.26 17:34:53', '0:18:00', '15/12/2026', '17:17:56', now), Date.UTC(2026, 11, 15, 16, 16, 53));
  assert.equal(context.parseCommandSentAt('16.12.26 00:04:00', '0:18:00', '15/12/2026', '23:50:00', Date.UTC(2026, 11, 15, 22, 50)), Date.UTC(2026, 11, 15, 22, 46));
  assert.equal(context.parseCommandSentAt('unbekannt', '0:18:00', '15/12/2026', '17:17:56', now), null);
});

test('plant Dörfer unabhängig voneinander', () => {
  const planner = createPlanner({ 1: incoming(0, 42), 2: incoming(0, 43) });
  planner.context.planAtts();
  assert.equal(planner.attacks(42).length, 1);
  assert.equal(planner.attacks(43).length, 1);
});

test('hält Rückkehr und Fünf-Sekunden-Abstand für viele Angriffsfolgen ein', () => {
  for (let firstGap = 1; firstGap <= 30; firstGap++) {
    for (let secondGap = 1; secondGap <= 30; secondGap++) {
      const planner = createPlanner({
        1: incoming(0), 2: incoming(firstGap), 3: incoming(firstGap + secondGap),
      });
      planner.context.planAtts();
      const attacks = planner.attacks(42);
      for (let index = 0; index < attacks.length; index++) {
        const attack = attacks[index];
        const schedule = planner.context.getAttackSchedule(attack, { frontbuffer: 5 });
        assert.equal(schedule.launchAt, attack.start - 5000);
        assert.ok(schedule.returnAt > attack.end);
        if (index > 0) {
          const previous = planner.context.getAttackSchedule(attacks[index - 1], { frontbuffer: 5 });
          assert.ok(schedule.launchAt >= previous.returnAt + 5000);
        }
      }
    }
  }
});

test('passt den wartenden Abbruch an ein verlängertes Paket an', () => {
  let now = 996000;
  let timer;
  let replanned = false;
  const attack = { start: 1000000, end: 1000000, sentAt: 995000, flag: 'submitted' };
  const link = { href: '/game.php?action=cancel' };
  const element = {
    each(callback) { callback.call(link); return this; },
    attr(name) { return name === 'href' ? this.href : this; },
    text() { return 'Raus_TS:998000'; },
    first() { return this; },
    click() { return this; },
    val() { return this; },
    prepend() { return this; },
  };
  const clock = class extends Date {
    static now() { return now; }
  };
  const location = { href: '' };
  const context = vm.createContext({
    Date: clock,
    getServerNow: () => now,
    parseCommandSentAt: () => 995000,
    planAtts: () => { replanned = true; },
    location,
    $: value => value === link ? link : element,
    getPageAttribute: () => 'run',
    getPlannedAttack: () => attack,
    updatePlannedAttack: (runId, updates) => Object.assign(attack, updates),
    storageGet: () => JSON.stringify({ frontbuffer: 5 }),
    setTimeout: callback => { timer = callback; },
  });
  element[0] = { querySelectorAll: () => [] };
  link.attr = name => name === 'href' ? link.href : undefined;
  vm.runInContext(section('getAttackSchedule', 'updatePlannedAttack') + section('onInfoCommand', 'matchesFilters'), context);
  context.onInfoCommand();
  assert.equal(replanned, true);
  attack.end = 1009000;
  now = 998000;
  timer();
  assert.equal(location.href, '');
  now = 1003000;
  timer();
  assert.equal(attack.flag, 'true');
  assert.equal(attack.canceledAt, 1003000);
  assert.match(location.href, /action=cancel/);
});

test('liest absolute Ankunftszeiten aus der Angriffsübersicht', () => {
  const context = vm.createContext({ Date });
  vm.runInContext(section('parseIncomingArrivalAt', 'deleteOldIncs'), context);
  const now = Date.UTC(2026, 11, 15, 16, 31, 23, 977);
  assert.equal(context.parseIncomingArrivalAt('morgen um 12:03:13', '15/12/2026', '17:31:23', now), Date.UTC(2026, 11, 16, 11, 3, 13));
  assert.equal(context.parseIncomingArrivalAt('heute um 18:17:11', '15/12/2026', '17:31:23', now), Date.UTC(2026, 11, 15, 17, 17, 11));
  assert.equal(context.parseIncomingArrivalAt('am 17.12. um 10:11:43', '15/12/2026', '17:31:23', now), Date.UTC(2026, 11, 17, 9, 11, 43));
  assert.equal(context.parseIncomingArrivalAt('am 01.01. um 00:01:00', '31/12/2026', '23:59:00', Date.UTC(2026, 11, 31, 22, 59)), Date.UTC(2026, 11, 31, 23, 1));
  assert.equal(context.parseIncomingArrivalAt('unbekannt', '15/12/2026', '17:31:23', now), null);
});

test('liest relevante Angriffe unabhängig von der Sortierung und ignoriert die Fußzeile', async () => {
  const data = { config: JSON.stringify({ rereadtime: 1, filters: { rules: [] } }), incs: '{}' };
  const row = (id, timestamp) => ({ id, timestamp, cells: [{ textContent: String(timestamp) }], querySelector: () => ({}) });
  const rows = [{}, row('later', 1100000), row('near', 1010000), { cells: [], querySelector: () => null }];
  const table = [{ querySelectorAll: () => [{ textContent: 'Ankunft' }] }];
  const context = vm.createContext({
    $: (selector, value) => {
      if (selector === '#incomings_table') return table;
      if (selector === 'tr') return rows;
      if (selector === 'td') return { first: () => ({ find: () => ({ length: 1 }) }) };
      return { text: () => '' };
    },
    storageGet: key => data[key],
    storageSet: (key, value) => { data[key] = value; },
    getServerNow: () => 1000000,
    parseIncomingArrivalAt: text => Number(text),
    getAttackName: () => '',
    getVillageID: () => 42,
    getAttackType: () => 'attack',
    getVillageKoords: () => ({ x: 500, y: 500 }),
    nearestTarget: () => ({ x: 501, y: 500 }),
    getIncID: value => value.id,
    matchesFilters: () => true,
    add_log: () => {},
  });
  vm.runInContext(source.slice(source.indexOf('  async function readNextIncs('), source.indexOf('  function parseIncomingArrivalAt(')), context);
  await context.readNextIncs();
  assert.deepEqual(Object.keys(JSON.parse(data.incs)), ['near']);
});

test('filtert nur nach Text und Dorfgruppe und lehnt alte Operatoren ab', () => {
  const context = vm.createContext({});
  vm.runInContext(source.slice(source.indexOf('  function matchesFilters('), source.indexOf('  async function readNextIncs(')), context);
  const groups = { groupIdsByVillage: new Map([['42', new Set(['7'])]]) };
  const filters = rule => ({ logic: 'and', rules: [rule] });
  assert.equal(context.matchesFilters('Off Angriff', 42, filters({ field: 'text', operator: 'contains', value: 'off' }), groups), true);
  assert.equal(context.matchesFilters('Off Angriff', 42, filters({ field: 'text', operator: 'not_contains', value: 'off' }), groups), false);
  assert.equal(context.matchesFilters('Off Angriff', 42, filters({ field: 'group', operator: 'in', value: '7' }), groups), true);
  assert.equal(context.matchesFilters('Off Angriff', 42, filters({ field: 'group', operator: 'not_in', value: '7' }), groups), false);
  assert.equal(context.matchesFilters('', 42, filters({ field: 'text', operator: 'is_empty' }), groups), false);
  assert.equal(context.matchesFilters('', 42, filters({ field: 'group', operator: 'no_group' }), groups), false);
});

test('erkennt die erste vollständige Zielkoordinate in eingefügtem Text', () => {
  const context = vm.createContext({});
  vm.runInContext(section('parseTargetCoordinates', 'getAttackName'), context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.parseTargetCoordinates('Dorf (436|463) 500|500'))), { x: '436', y: '463' });
  assert.equal(context.parseTargetCoordinates('1436|463'), null);
  assert.equal(context.parseTargetCoordinates('436|4630'), null);
  assert.equal(context.parseTargetCoordinates('436|46'), null);
});

test('zeigt die Einstellungen und speichert eingefügte Koordinaten', () => {
  const elements = [];
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.events = {}; this.attrs = {}; elements.push(this); }
    attr(name, value) { if (value === undefined) return this.attrs[name]; this.attrs[name] = value; return this; }
    addClass(value) { this.attrs.class = value; return this; }
    css(values) { this.styles = { ...this.styles, ...values }; return this; }
    text(value) { if (value === undefined) return this.content || ''; this.content = value; return this; }
    val(value) { if (value === undefined) return this.value; this.value = value; return this; }
    prop() { return this; }
    on(name, callback) { this.events[name] = callback; return this; }
    click(callback) { return this.on('click', callback); }
    change(callback) { return this.on('change', callback); }
    append(...children) { this.children.push(...children); return this; }
    appendTo(parent) { $(parent).append(this); return this; }
    prependTo(parent) { parent.prepend(this); return this; }
    prepend(...children) { this.children.unshift(...children); return this; }
    empty() { this.children = []; return this; }
  }
  const data = {
    config: JSON.stringify({ rereadtime: 10, frontbuffer: 5, debug: 'false', filters: { logic: 'and', rules: [] } }),
    target_list: JSON.stringify({ 0: { x: 500, y: 500 } }),
    template: 'Deff#42',
  };
  const document = { head: {} };
  const window = {};
  const context = vm.createContext({
    $, document, window,
    TribalWars: { buildURL: () => '/game.php?screen=place&mode=templates' },
    storageGet: (key, fallback) => data[key] ?? fallback,
    storageSet: (key, value) => { data[key] = value; },
    getSymbolStatus: () => 'offline',
  });
  function $(value) {
    if (value instanceof Element) return value;
    if (typeof value === 'string' && value.startsWith('<')) return new Element(value.slice(1, -1));
    return new Element('selection');
  }
  vm.runInContext(section('parseTargetCoordinates', 'getAttackName') + section('init_UI', 'toggleRunning'), context);
  context.init_UI();
  const labels = elements.map(element => element.content);
  for (const label of ['Auto: Raussteller', 'Bedingungen', 'Zeiten', 'Allgemeine Einstellungen', 'Deff']) {
    assert.ok(labels.includes(label), label);
  }
  assert.ok(!labels.includes('Angriffe nur bei passenden Bedingungen rausstellen:'));
  assert.ok(!labels.includes('Verknüpfung:'));
  assert.ok(!labels.includes('Zurücksetzen'));
  const actions = elements.find(element => element.attrs.class === 'raussteller-actions');
  assert.deepEqual(actions.children.map(element => element.content), ['Start/Stop', 'Vorlage auswählen', 'Schließen']);
  assert.equal(actions.children[2].styles['margin-left'], 'auto');
  const addFilter = elements.find(element => element.content === '+ Bedingung');
  addFilter.events.click();
  const filterLabels = elements.map(element => element.content);
  assert.ok(filterLabels.includes('enthält Text nicht'));
  assert.ok(!filterLabels.includes('ist leer'));
  assert.deepEqual(JSON.parse(data.config).filters.rules, [{ field: 'text', operator: 'contains', value: '' }]);
  const target = elements.find(element => element.attrs['aria-label'] === 'Rausstell-Ziel');
  target.val('Dorf (436|463) und 500|500');
  target.events.input.call(target);
  assert.equal(target.val(), '436|463');
  assert.deepEqual(JSON.parse(data.target_list)[0], { x: '436', y: '463' });
  assert.equal(data.template, 'Deff#42');
});

test('speichert die Auswahl auf der Truppenvorlagen-Seite', () => {
  let handler;
  let saved;
  const button = {
    attr() { return this; }, addClass() { return this; }, text() { return this; },
    insertAfter() { return this; }, on(event, callback) { handler = callback; return this; },
  };
  const selected = { first() { return this; }, attr() { return '#42'; }, text() { return 'Deff'; } };
  const context = vm.createContext({
    $: selector => selector === '<button>' ? button : selector.includes('li.selected') ? selected : {},
    storageSet: (key, value) => { saved = [key, value]; },
    UI: {},
  });
  vm.runInContext(section('onTemplateOverview', 'applyTroopSelection'), context);
  context.onTemplateOverview();
  handler();
  assert.deepEqual(saved, ['template', 'Deff#42']);
});