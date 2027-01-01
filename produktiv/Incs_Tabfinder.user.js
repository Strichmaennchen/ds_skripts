// ==UserScript==
// @name         Incs: Tabfinder
// @namespace    strichmaennchen.tampermonkey.incs-tabfinder
// @version      1.2.49
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Incs_Tabfinder.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Incs_Tabfinder.user.js
// @description  Sidepanel mit Tab-Möglichkeiten aus eigenen und Stammesdörfern für eingehende Angriffe.
// @match        https://*.die-staemme.de/game.php*screen=overview_villages*mode=incomings*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

/*
Funktionsbeschreibung (Sollverhalten):

- **Baseline:**
  - Beim Start die Befehlsübersicht einmalig als Baseline einlesen.
  - Baseline-Befehle dienen als Vergleichsdaten und werden nicht als neue Panel-Einträge behandelt.
  - Danach neue Angriffe mit Baseline-Befehlen und anderen erfassten Angriffen vergleichen.

- **Kritikalität:**
  - Ankunftszeiten für den Vergleich auf die Sekunde genau betrachten.
  - Gleiches Ziel und gleiche Ankunftssekunde -> Rot.
  - Gleiches Ziel und genau eine Sekunde spätere Ankunft -> Gelb.
  - Alle übrigen Angriffe -> Grün.
  - Erkannte Späher-Laufzeit -> immer Grün.
  - Erkannte AG-Laufzeit -> immer Rot.
  - Die Späher- und AG-Regeln haben Vorrang vor den allgemeinen Zeitregeln.

- **Zusammenfassen:**
  - Angriffe nur zusammenfassen, wenn Ziel, Ankunftssekunde, Herkunftsdorf und erkannte Laufzeit/Einheit übereinstimmen.
  - Angriffe, die nicht alle diese Kriterien erfüllen, bleiben getrennte Panel-Einträge.
  - Die Anzahl für Fake Trains vor dem Zusammenfassen ermitteln.

- **Tab-Status:**
  - Tab- und AG-Symbole im Panel unabhängig voneinander anzeigen.
  - Passende Unterstützung: gleiches Ziel und gleiche Ankunftssekunde, aus dem eigenen Dorf oder einem konfiguriert zugelassenen Stammesdorf.
  - Passende Unterstützung ohne passenden AG-Angriff -> „Getabbt“.
  - Keine passende Unterstützung -> „Nicht Getabbt“.
  - Wenn passende AG-Angriffe existieren, „Getabbt“ nur anzeigen, wenn eine passende Unterstützungszeile in der per Fetch gelesenen Übersicht oberhalb einer passenden AG-Zeile steht.
  - Wenn passende AG-Angriffe existieren, aber keine passende Unterstützung oberhalb einer passenden AG-Zeile steht -> „Nicht Getabbt“.
  - „Oberhalb“ bezeichnet die Reihenfolge der Zeilen in der ausgelesenen Übersicht.

- **AG-Zuordnung:**
  - AG-Angriff bedeutet: Angriff mit erkannter AG-Laufzeit.
  - AG-Angriffe an alle vorhandenen Nicht-AG-Panel-Einträge mit gleichem Ziel und gleicher Ankunftssekunde anhängen.
  - Herkunft und Laufzeit der Panel-Einträge sind für diese Zuordnung unerheblich.
  - Jeder passende Panel-Eintrag zeigt das AG-Symbol beziehungsweise den Status „AGs angehängt“.
  - Ein AG-Angriff bekommt keinen eigenen Panel-Eintrag, wenn mindestens ein passender Nicht-AG-Panel-Eintrag existiert.
  - Gibt es keinen passenden Nicht-AG-Panel-Eintrag mit gleichem Ziel und gleicher Ankunftssekunde, bleibt der AG-Angriff als eigener Panel-Eintrag sichtbar.

- **Fake Train:**
  - Voraussetzung: mindestens vier einzelne Angriffe mit gleichem Ziel, gleicher Ankunftssekunde, gleichem Herkunftsdorf und gleicher erkannter Laufzeit/Einheit.
  - Keiner der mindestens vier Angriffe darf eine erkannte AG-Laufzeit haben.
  - Die Mindestanzahl vor dem Zusammenfassen prüfen.
  - Jeden Panel-Eintrag dieser qualifizierenden Gruppe mit „Fake Train angehängt“ markieren.
  - Für den Fake Train keinen eigenen Panel-Eintrag erzeugen.

- **Spalte Train?:**
  - Es gibt 2 Symbole in der Spalte. 1 Symbol für den Tab-Status und 1 Symbol für den AG-Status.
  - Zustände für Tab-Status: „Nicht Getabbt“ und „Getabbt“
  - Zustände für AG-Status: „Keine AGs angehängt“, „AGs angehängt“ und „Fake Train angehängt“
  - Wenn AGs und Fake Train zugleich zutreffen, zeigt das AG-Symbol „AGs angehängt“; pro Symbol wird genau ein Zustand angezeigt.
*/

(() => {
    "use strict";

    // Minuten pro Feld, aufsteigend sortiert
    const UNITS = [
        { id: "spy", name: "Späher", speed: 9, tab: false, label: /sp(?:ä|ae)h(?:er)?|\bspy\b|\bscout\b/i },
        { id: "light", name: "LKAV", speed: 10, label: /\blkav|\blk\b|leichte kav/i },
        { id: "heavy", name: "SKAV", speed: 11, label: /\bskav|\bsk\b|schwere kav/i },
        { id: "axe", name: "Axt", speed: 18, label: /\baxt|speer/i },
        { id: "sword", name: "Schwert", speed: 22, label: /schwert/i },
        { id: "ram", name: "Ramme", speed: 30, label: /\bramm|\bkata/i },
        { id: "snob", name: "AG", speed: 35, label: /\bag\b|adelsg|\bsnob\b/i }
    ];
    const LEVELS = [
        { color: "#2e9e2e", name: "Grün" },
        { color: "#e8b800", name: "Gelb" },
        { color: "#d32f2f", name: "Rot" }
    ];
    const TRIBE_MAX_AGE = 60 * 60 * 1000;
    const TRIBE_RETRY = 5 * 60 * 1000;
    const MIN_FETCH_GAP = 1000;
    const FETCH_DEBOUNCE = 1000;
    const PREFIX = `incs_tabfinder_${game_data.world}_`;

    const load = (key, fallback) => {
        try {
            return JSON.parse(localStorage.getItem(PREFIX + key)) ?? fallback;
        } catch {
            return fallback;
        }
    };
    const save = (key, value) => localStorage.setItem(PREFIX + key, JSON.stringify(value));

    const settings = {
        allyId: String(game_data.player.ally || ""),
        level: 0,
        units: UNITS.filter(unit => unit.tab !== false).map(unit => unit.id),
        refresh: 0,
        active: true,
        sendWindow: 5,
        maxOwnTabs: 6,
        ignored: load("ignored", []),
        ignoredIds: load("ignoredIds", []),
        position: { left: 10, top: Math.round(window.innerHeight * 0.75) },
        collapsed: true,
        ...load("settings", {})
    };
    if (settings.allyId === "0") settings.allyId = "";
    settings.collapsed = settings.collapsed === true || settings.collapsed === "true";
    settings.sendWindow = Number.isInteger(Number(settings.sendWindow)) && Number(settings.sendWindow) >= 1
        ? Number(settings.sendWindow) : 5;
    settings.ignored = Array.isArray(settings.ignored) ? settings.ignored : [];
    settings.maxOwnTabs = Number.isInteger(Number(settings.maxOwnTabs)) && Number(settings.maxOwnTabs) >= 1
        ? Number(settings.maxOwnTabs) : 6;
    settings.ignoredIds = [];
    save("ignoredIds", []);

    let attacks = new Map();
    let supports = new Map();
    let discoverySequence = 0;
    const startupAttackIds = new Set();

    function savePanelState() {
        if (!settings.active) return;
        save("panelState", {
            attacks: [...attacks.values()].map(attack => ({
                ...attack,
                travelCache: undefined
            })),
            supports: [...supports.values()].map(support => ({ ...support }))
        });
    }

    function loadPanelState() {
        const state = load("panelState", null);
        if (!state) return;
        attacks = new Map((Array.isArray(state.attacks) ? state.attacks : []).map(attack => {
            const restored = { ...attack, travelCache: new Map() };
            return [String(restored.id), restored];
        }));
        supports = new Map((Array.isArray(state.supports) ? state.supports : []).map(support =>
            [String(support.id), { ...support }]));
        discoverySequence = [...attacks.values()].reduce((maximum, attack) =>
            Math.max(maximum, Number(attack.discoveryOrder) || 0), 0);
    }

    function reconcilePanelBaseline(snapshot) {
        const now = serverNow();
        const nextAttacks = new Map();
        for (const [id, attack] of attacks) {
            const current = snapshot.get(id);
            if (!current || current.arrival < now) continue;
            const restored = {
                ...attack,
                ...current,
                baseline: true,
                rawCount: attack.rawCount || 1,
                summaryIds: attack.summaryIds || [String(id)],
                calculatedAt: attack.calculatedAt || now,
                calculatedUntil: attack.calculatedUntil || now + settings.sendWindow * 60 * 1000,
                travelCache: attack.travelCache || new Map(),
                discoveryOrder: attack.discoveryOrder || ++discoverySequence
            };
            nextAttacks.set(String(id), restored);
        }
        for (const [id, attack] of snapshot) {
            if (nextAttacks.has(String(id)) || attack.arrival < now) continue;
            nextAttacks.set(String(id), {
                ...attack,
                baseline: true,
                rawCount: 1,
                summaryIds: [String(id)],
                calculatedAt: now,
                calculatedUntil: now + settings.sendWindow * 60 * 1000,
                travelCache: new Map(),
                discoveryOrder: ++discoverySequence
            });
        }
        attacks = nextAttacks;
        lastHtml = "";
        savePanelState();
    }

    function prepareTribeCache(data) {
        if (!data) return null;
        data.ownVillages = (data.villages || []).filter(village => village.player === data.playerId);
        data.tribeVillages = (data.villages || []).filter(village => village.player !== data.playerId);
        if (!data.villageById) {
            data.villageById = {};
            for (const village of data.villages || []) data.villageById[village.id] = village;
        }
        return data;
    }

    let tribe = prepareTribeCache(load("tribe", null));
    let tribeLoading = false;
    let fetching = false;
    let fetchTimer = null;
    let nextAutoFetchAt = null;
    let fetchRequestedAt = 0;
    let blocked = false;
    let errorText = "";
    let lastSync = { at: Date.now(), counter: readCounter(), supportCounter: readSupportCounter(), arrived: 0 };

    // Serverzeit als "Wanduhr" in UTC-Feldern, unabhängig von der Zeitzone des Browsers
    const clockOffset = (() => {
        const date = document.querySelector("#serverDate")?.textContent.match(/(\d+)\/(\d+)\/(\d+)/);
        const time = document.querySelector("#serverTime")?.textContent.match(/(\d+):(\d+):(\d+)/);
        const base = () => Number(window.Timing?.getCurrentServerTime?.()) || Date.now();
        if (!date || !time) return -new Date().getTimezoneOffset() * 60000;
        const wall = Date.UTC(+date[3], date[2] - 1, +date[1], +time[1], +time[2], +time[3]);
        return Math.round((wall - base()) / 900000) * 900000;
    })();

    function serverNow() {
        const date = document.querySelector("#serverDate")?.textContent.match(/(\d+)\/(\d+)\/(\d+)/);
        const time = document.querySelector("#serverTime")?.textContent.match(/(\d+):(\d+):(\d+)/);
        if (date && time) {
            return Date.UTC(+date[3], date[2] - 1, +date[1], +time[1], +time[2], +time[3]);
        }
        return (Number(window.Timing?.getCurrentServerTime?.()) || Date.now()) + clockOffset;
    }

    const pad = value => String(value).padStart(2, "0");
    const formatTime = timestamp => {
        const date = new Date(timestamp);
        return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
    };
    const formatDateTime = timestamp => {
        const date = new Date(timestamp);
        return `${pad(date.getUTCDate())}.${pad(date.getUTCMonth() + 1)}.${date.getUTCFullYear()} ${formatTime(timestamp)}`;
    };
    const formatArrivalText = timestamp => {
        const now = new Date(serverNow());
        const arrival = new Date(timestamp);
        const today = now.getUTCFullYear() === arrival.getUTCFullYear() &&
            now.getUTCMonth() === arrival.getUTCMonth() && now.getUTCDate() === arrival.getUTCDate();
        const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
        const isTomorrow = tomorrow.getUTCFullYear() === arrival.getUTCFullYear() &&
            tomorrow.getUTCMonth() === arrival.getUTCMonth() && tomorrow.getUTCDate() === arrival.getUTCDate();
        if (today) return `heute um ${formatTime(timestamp)}`;
        if (isTomorrow) return `morgen um ${formatTime(timestamp)}`;
        return `${pad(arrival.getUTCDate())}.${pad(arrival.getUTCMonth() + 1)}.${arrival.getUTCFullYear()} um ${formatTime(timestamp)}`;
    };
    const escapeHtml = text => String(text).replace(/[&<>"]/g,
        char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char]));

    function readCounter() {
        const value = Number.parseInt(document.querySelector("#incomings_amount")?.textContent, 10);
        return Number.isFinite(value) ? value : null;
    }

    function readSupportCounter() {
        const value = Number.parseInt(document.querySelector("#supports_amount")?.textContent, 10);
        return Number.isFinite(value) ? value : null;
    }

    function parseArrival(text) {
        const match = text.trim().match(
            /^(?:(heute|morgen)\s+um|(?:am\s+)?(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})?(?:\s*um)?)\s*(\d{1,2}):(\d{2}):(\d{2})/i
        );
        if (!match) return null;
        const today = new Date(serverNow());
        let year = today.getUTCFullYear();
        let month = today.getUTCMonth();
        let day = today.getUTCDate();
        if (match[1]) {
            if (match[1].toLowerCase() === "morgen") day++;
        } else {
            day = +match[2];
            month = match[3] - 1;
            if (match[4]) year = +match[4] + (match[4].length === 2 ? 2000 : 0);
            else if (month < today.getUTCMonth()) year++;
        }
        return Date.UTC(year, month, day, +match[5], +match[6], +match[7]);
    }

    function parseCoords(text) {
        const matches = [...String(text).matchAll(/\((\d{1,3})\|(\d{1,3})\)/g)];
        const match = matches[matches.length - 1];
        return match ? { x: +match[1], y: +match[2] } : null;
    }

    const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const travelTime = (from, to, unit) => Math.round(distance(from, to) * unit.speed * 60) * 1000;

    function isScoutAttack(row, label) {
        const rowHtml = row?.innerHTML || "";
        return /(?:\bsp(?:ä|ae)h(?:er)?\b|\bspy\b|\bscout\b)/i.test(label) ||
            /(?:unit_(?:spy|spae?her)|spy\.png|spae?her\.png|alt=["'][^"']*(?:späher|spaeher|spy|scout))/i.test(rowHtml);
    }

    function detectUnit(origin, target, arrival, label, known) {
        const remaining = arrival - serverNow();
        const labelUnit = UNITS.findIndex(unit => unit.label.test(label));
        if (labelUnit >= 0 && UNITS[labelUnit].id === "spy") return labelUnit;

        let index = UNITS.findIndex(unit => travelTime(origin, target, unit) + 1000 >= remaining);
        if (index < 0) index = UNITS.length - 1;
        // Spätere Schätzungen können nur zu schnell ausfallen, daher zählt die langsamste.
        return labelUnit >= 0 ? Math.max(index, labelUnit) : Math.max(index, known ?? 0);
    }

    function parseTable(table) {
        console.log("[Incs Tabfinder] Angriffsübersicht auslesen gestartet.");
        if (!table) {
            console.log("[Incs Tabfinder] Angriffsübersicht auslesen beendet: Tabelle nicht gefunden.");
            return null;
        }
        const header = [...table.rows].find(row =>
            [...row.cells].some(cell => cell.textContent.trim() === "Herkunft"));
        if (!header) {
            console.log("[Incs Tabfinder] Angriffsübersicht auslesen beendet: Tabellenkopf nicht gefunden.");
            return null;
        }
        const column = name => [...header.cells].findIndex(cell => cell.textContent.trim() === name);
        const targetColumn = column("Ziel");
        const originColumn = column("Herkunft");
        const arrivalColumn = column("Ankunft");
        if (targetColumn < 0 || originColumn < 0 || arrivalColumn < 0) {
            console.log("[Incs Tabfinder] Angriffsübersicht auslesen beendet: erforderliche Spalte fehlt.");
            return null;
        }

        const knownUnits = load("units", {});
        const result = new Map();
        for (const [overviewOrder, row] of [...table.rows].entries()) {
            const firstCellText = row.cells[0]?.textContent.trim().toLowerCase() || "";
            if (row.dataset.commandType !== "attack" && !firstCellText.startsWith("angriff")) continue;
            const checkbox = row.querySelector('input[name^="id_"]');
            if (!checkbox) continue;
            const id = checkbox.name.slice(3);
            const targetCell = row.cells[targetColumn];
            const target = parseCoords(targetCell?.textContent);
            const origin = parseCoords(row.cells[originColumn]?.textContent);
            const arrival = parseArrival(row.cells[arrivalColumn]?.textContent || "");
            const href = targetCell?.querySelector("a")?.getAttribute("href") || "";
            const targetId = (href.match(/[?&]id=(\d+)/) || href.match(/[?&]village=(\d+)/))?.[1];
            if (!target || !origin || !arrival || !targetId || arrival < serverNow()) continue;

            const label = row.querySelector(".quickedit-label")?.textContent || "";
            const originHref = row.cells[originColumn]?.querySelector("a")?.getAttribute("href") || "";
            const originVillageId = (originHref.match(/[?&](?:id|village)=(\d+)/) || [])[1] || "";
            const unit = detectUnit(origin, target, arrival, label, knownUnits[id]);
            const scout = UNITS[unit]?.id === "spy" || isScoutAttack(row, label);
            result.set(id, { id, target, targetId, originVillageId, arrival, unit, scout, overviewOrder });
        }
        console.log(`[Incs Tabfinder] Angriffsübersicht auslesen beendet: ${result.size} Angriff(e).`);
        return result;
    }

    function parseSupportTable(table) {
        if (!table) return new Map();
        const header = [...table.rows].find(row =>
            [...row.cells].some(cell => cell.textContent.trim() === "Herkunft"));
        if (!header) return new Map();
        const column = name => [...header.cells].findIndex(cell => cell.textContent.trim() === name);
        const targetColumn = column("Ziel");
        const originColumn = column("Herkunft");
        const arrivalColumn = column("Ankunft");
        if (targetColumn < 0 || originColumn < 0 || arrivalColumn < 0) return new Map();

        const result = new Map();
        for (const [overviewOrder, row] of [...table.rows].entries()) {
            if (row.dataset.commandType !== "support") continue;
            const checkbox = row.querySelector('input[name^="id_"]');
            if (!checkbox) continue;
            const id = checkbox.name.slice(3);
            const targetCell = row.cells[targetColumn];
            const target = parseCoords(targetCell?.textContent);
            const arrival = parseArrival(row.cells[arrivalColumn]?.textContent || "");
            const href = targetCell?.querySelector("a")?.getAttribute("href") || "";
            const targetId = (href.match(/[?&]id=(\d+)/) || href.match(/[?&]village=(\d+)/))?.[1];
            const originHref = row.cells[originColumn]?.querySelector("a")?.getAttribute("href") || "";
            const originVillageId = (originHref.match(/[?&](?:id|village)=(\d+)/) || [])[1] || "";
            if (!target || !targetId || !arrival || arrival < serverNow()) continue;
            result.set(id, { id, targetId, arrival, originVillageId, overviewOrder });
        }
        return result;
    }

    const arrivalSecond = arrival => Math.floor(Number(arrival) / 1000);
    const sameTargetSecond = (first, second) =>
        String(first.targetId) === String(second.targetId) &&
        arrivalSecond(first.arrival) === arrivalSecond(second.arrival);
    const originKey = attack => attack.originVillageId || `${attack.origin?.x ?? ""}|${attack.origin?.y ?? ""}`;
    const isNobleAttack = attack => UNITS[attack.unit]?.id === "snob";

    function getTrainStatus(attack) {
        const matchingSupports = [...supports.values()].filter(support => sameTargetSecond(support, attack));
        const exactAttacks = [...attacks.values()].filter(candidate => sameTargetSecond(candidate, attack));
        const matchingNobleAttacks = exactAttacks.filter(isNobleAttack);
        const noble = matchingNobleAttacks.length > 0;
        const eligibleSupports = matchingSupports.filter(support => {
            const village = tribe?.villageById?.[support.originVillageId];
            if (!village) return false;
            if (String(village.player) === String(game_data.player.id)) return true;
            return tribe?.allyId === settings.allyId &&
                tribe?.allyByPlayer?.[village.player] === settings.allyId;
        });
        const tabbed = eligibleSupports.some(support =>
            matchingNobleAttacks.length === 0 ||
            matchingNobleAttacks.some(nobleAttack => support.overviewOrder < nobleAttack.overviewOrder));
        const sameFakeTrainGroup = exactAttacks.filter(candidate =>
            originKey(candidate) === originKey(attack) && candidate.unit === attack.unit);
        const attackCount = sameFakeTrainGroup.reduce((count, candidate) => count + (candidate.rawCount || 1), 0);
        const fake = !isNobleAttack(attack) && attackCount >= 4;
        return { tabbed, noble, fake };
    }

    function isAttachedNobleAttack(attack, panelAttacks) {
        if (!isNobleAttack(attack)) return false;
        return panelAttacks.some(candidate =>
            candidate !== attack && !candidate.baseline && !isNobleAttack(candidate) && sameTargetSecond(candidate, attack));
    }

    function isIgnoredAttack(attack) {
        if (settings.ignoredIds.includes(String(attack.id))) return true;
        if (!tribe) return false;
        const originVillage = tribe.villageById?.[attack.originVillageId];
        const originPlayerId = originVillage?.player || attack.originPlayerId || "";
        const originAllyId = tribe.allyByPlayer?.[originPlayerId] || "";
        return settings.ignored.some(entry => entry.key === originPlayerId || entry.key === originAllyId);
    }

    function applySnapshot(snapshot, isStartupBaseline = false) {
        const now = serverNow();
        if (isStartupBaseline) {
            for (const id of snapshot.keys()) startupAttackIds.add(String(id));
            reconcilePanelBaseline(snapshot);
            lastHtml = "";
            savePanelState();
            return;
        }

        const next = new Map();
        const grouped = new Map();
        for (const [id, attack] of snapshot) {
            if (isIgnoredAttack(attack)) continue;

            if (startupAttackIds.has(String(id)) || attack.baseline) {
                const previous = attacks.get(id);
                attack.baseline = true;
                attack.rawCount = previous?.rawCount || 1;
                attack.summaryIds = previous?.summaryIds || [String(id)];
                attack.calculatedAt = previous?.calculatedAt || now;
                attack.calculatedUntil = previous?.calculatedUntil || now + settings.sendWindow * 60 * 1000;
                attack.travelCache = previous?.travelCache || new Map();
                attack.discoveryOrder = previous?.discoveryOrder || ++discoverySequence;
                next.set(id, attack);
                continue;
            }

            const key = `${attack.targetId}_${arrivalSecond(attack.arrival)}_${originKey(attack)}_${attack.unit}`;
            const previous = attacks.get(id);
            const existing = grouped.get(key);
            if (existing) {
                if (!existing.summaryIds.includes(String(id))) {
                    existing.rawCount = (existing.rawCount || 1) + 1;
                    existing.summaryIds.push(String(id));
                }
                if (UNITS[attack.unit]?.id === "snob") {
                    existing.unit = attack.unit;
                    existing.scout = false;
                } else if (!existing.scout && UNITS[attack.unit]?.id === "spy") {
                    existing.unit = attack.unit;
                    existing.scout = true;
                }
                continue;
            }

            attack.rawCount = previous?.rawCount || 1;
            attack.summaryIds = previous?.summaryIds || [String(id)];
            attack.calculatedAt = previous?.calculatedAt || now;
            attack.calculatedUntil = previous?.calculatedUntil || now + settings.sendWindow * 60 * 1000;
            attack.travelCache = previous?.travelCache || new Map();
            attack.discoveryOrder = previous?.discoveryOrder || ++discoverySequence;
            grouped.set(key, attack);
            next.set(id, attack);
        }
        attacks = next;
        lastHtml = "";
        save("units", Object.fromEntries([...attacks].map(([attackId, attack]) => [attackId, attack.unit])));
        savePanelState();
    }

    function resetAttackInfo() {
        attacks = new Map();
        supports = new Map();
        startupAttackIds.clear();
        discoverySequence = 0;
        settings.ignoredIds = [];
        save("ignoredIds", []);
        save("units", {});
        save("panelState", { attacks: [], supports: [] });
        lastSync = { at: Date.now(), counter: readCounter(), supportCounter: readSupportCounter(), arrived: 0 };
        lastHtml = "";
        fetchRequestedAt = 0;
        clearTimeout(fetchTimer);
        fetchTimer = null;
        blocked = false;
        errorText = "";
    }

    async function fetchAttacks(isStartupBaseline = false) {
        if (!settings.active) return;
        if (fetching || blocked) {
            queueAttackFetch("Abruf läuft noch");
            return;
        }
        if (Date.now() - fetchRequestedAt < MIN_FETCH_GAP) return;
        fetching = true;
        console.log("[Incs Tabfinder] Angriffsübersicht laden gestartet.");
        if (document.hidden) console.log("[Incs Tabfinder] Seite im Hintergrund geholt.");
        const url = "/game.php?screen=overview_villages&mode=incomings&type=unignored&subtype=all&group=0&page=-1";
        try {
            const response = await fetch(url, { credentials: "include" });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const doc = new DOMParser().parseFromString(await response.text(), "text/html");
            if (doc.querySelector("#bot_check, .bot-protection-row, [data-sitekey]")) {
                blocked = true;
                throw new Error("Botschutz erkannt, Nachladen gestoppt.");
            }
            if (!doc.querySelector("#content_value")) throw new Error("Übersicht nicht lesbar.");
            const table = doc.querySelector("#incomings_table");
            if (!table) {
                const liveCounter = readCounter();
                if (liveCounter === 0) {
                    attacks = new Map();
                    lastHtml = "";
                    savePanelState();
                    render();
                }
                throw new Error("Angriffstabelle nicht gefunden.");
            }
            const snapshot = parseTable(table);
            if (!snapshot) throw new Error("Angriffstabelle nicht lesbar.");
            supports = parseSupportTable(table);
            applySnapshot(snapshot, isStartupBaseline);
            errorText = "";
        } catch (error) {
            errorText = `Angriffe: ${error.message}`;
        }
        lastSync = { at: Date.now(), counter: readCounter(), supportCounter: readSupportCounter(), arrived: 0 };
        if (settings.refresh > 0) nextAutoFetchAt = getNextAutoFetchAt();
        fetching = false;
        console.log("[Incs Tabfinder] Angriffsübersicht laden beendet.");
        render();
    }

    function queueAttackFetch(reason = "Angriffszähler geändert") {
        if (!settings.active) return;
        if (blocked) return;
        if (fetching) {
            clearTimeout(fetchTimer);
            fetchRequestedAt = Date.now();
            fetchTimer = setTimeout(() => {
                fetchTimer = null;
                fetchAttacks();
            }, FETCH_DEBOUNCE);
            console.log(`[Incs Tabfinder] Angriffsübersicht erneut geplant (${reason}, Abruf läuft).`);
            return;
        }
        clearTimeout(fetchTimer);
        fetchRequestedAt = Date.now();
        fetchTimer = setTimeout(() => {
            fetchTimer = null;
            fetchAttacks();
        }, FETCH_DEBOUNCE);
        console.log(`[Incs Tabfinder] Angriffsübersicht geplant (${reason}).`);
    }

    function needsFetch() {
        if (!settings.active || fetching || blocked) return false;
        if (settings.refresh > 0) {
            if (nextAutoFetchAt === null) nextAutoFetchAt = getNextAutoFetchAt();
            if (Date.now() >= nextAutoFetchAt) {
                nextAutoFetchAt = getNextAutoFetchAt();
                queueAttackFetch(`Periodisches Nachladen nach ${settings.refresh}s mit Jitter`);
                return true;
            }
        }
        const counter = readCounter();
        const supportCounter = readSupportCounter();
        if (counter === null || lastSync.counter === null) return false;

        if (supportCounter !== null && lastSync.supportCounter !== null &&
            supportCounter !== lastSync.supportCounter) {
            if (!fetchTimer) queueAttackFetch("Unterstützungscounter geändert");
            return true;
        }

        const expectedCounter = lastSync.counter - lastSync.arrived;
        if (counter !== lastSync.counter) {
            if (!fetchTimer) queueAttackFetch("Zählerabweichung");
            return true;
        }
        if (counter > expectedCounter) {
            if (!fetchTimer) queueAttackFetch(`Counter höher als erwartet: ist ${counter}, erwartet ${expectedCounter}`);
            return true;
        }
        return false;
    }

    function getNextAutoFetchAt() {
        if (settings.refresh <= 0) return null;
        const base = settings.refresh * 1000;
        const jitterLimit = Math.min(1000, base * 0.15);
        const jitter = (Math.random() * 2 - 1) * jitterLimit;
        return Date.now() + Math.max(250, base + jitter);
    }

    async function fetchRows(file) {
        const response = await fetch(`/map/${file}.txt`, { credentials: "include" });
        if (!response.ok) throw new Error(`${file}.txt: HTTP ${response.status}`);
        return (await response.text()).trim().split("\n").map(line => line.split(","));
    }

    async function updateTribe() {
        if (!settings.active) return;
        const allyId = settings.allyId;
        const playerId = String(game_data.player.id);
        const isCurrent = () => tribe?.allyId === allyId && tribe?.playerId === playerId &&
            Date.now() - tribe.fetchedAt < TRIBE_MAX_AGE;
        if (tribeLoading || blocked || isCurrent()) return;
        // Ein anderer Tab kann die Daten inzwischen geladen haben.
        tribe = prepareTribeCache(load("tribe", tribe));
        const attempt = load("attempt", null);
        if (isCurrent() || (attempt?.allyId === allyId && Date.now() - attempt.at < TRIBE_RETRY)) return;

        tribeLoading = true;
        save("attempt", { allyId, at: Date.now() });
        try {
            const [playerRows, villageRows, allyRows] = await Promise.all([fetchRows("player"), fetchRows("village"), fetchRows("ally")]);
            const players = {};
            const allyByPlayer = {};
            const allyNameRow = allyRows.find(row => row[0] === allyId);
            const allyName = allyNameRow ? decodeURIComponent(allyNameRow[1].replace(/\+/g, " ")) : "";
            const allyTag = allyNameRow ? decodeURIComponent(allyNameRow[2].replace(/\+/g, " ")) : "";
            for (const [id, name, ally] of playerRows) {
                allyByPlayer[id] = ally;
                if ((allyId && ally === allyId) || id === playerId) {
                    players[id] = decodeURIComponent(name.replace(/\+/g, " "));
                }
            }
            const villages = villageRows
                .filter(row => players[row[4]])
                .map(row => ({ id: row[0], x: +row[2], y: +row[3], player: row[4] }));
            const villageById = {};
            for (const row of villageRows) {
                villageById[row[0]] = { id: row[0], x: +row[2], y: +row[3], player: row[4] };
            }
            tribe = prepareTribeCache({ allyId, playerId, allyName, allyTag, fetchedAt: Date.now(), players, allyByPlayer, villages, villageById });
            save("tribe", tribe);
        } catch (error) {
            errorText = `Stammesdaten: ${error.message}`;
        }
        tribeLoading = false;
        render();
    }

    function getLevel(attack, seconds) {
        if (attack.scout || UNITS[attack.unit]?.id === "spy") return 0;
        if (UNITS[attack.unit]?.id === "snob") return 2;
        const second = Math.floor(attack.arrival / 1000);
        const exactCount = seconds.get(`${attack.targetId}_${second}`) || 0;
        if (exactCount > 1) return 2;
        if ((seconds.get(`${attack.targetId}_${second - 1}`) || 0) > 0) return 1;
        return 0;
    }

    function findOptions(attack) {
        if (!settings.active) return { own: [], others: [] };
        const now = serverNow();
        const windowStart = attack.calculatedAt || now;
        const windowEnd = windowStart + settings.sendWindow * 60 * 1000;
        const arrival = Math.floor(attack.arrival / 1000) * 1000;
        const unitsKey = settings.units.join("|");
        if (findOptions.unitsKey !== unitsKey) {
            findOptions.unitsKey = unitsKey;
            findOptions.units = UNITS.filter(unit => settings.units.includes(unit.id));
        }
        const units = findOptions.units;
        attack.travelCache ||= new Map();
        const own = [];
        const others = [];
        const appendOptions = (village, isOwn) => {
            if (village.id === attack.targetId) return;
            for (const unit of units) {
                const cacheKey = `${village.id}_${unit.id}`;
                let travel = attack.travelCache.get(cacheKey);
                if (travel === undefined) {
                    travel = travelTime(village, attack.target, unit);
                    attack.travelCache.set(cacheKey, travel);
                }
                const sendAt = arrival - travel;
                if (sendAt <= now || sendAt < windowStart || sendAt > windowEnd) continue;
                (isOwn ? own : others).push({ village, unit, sendAt });
            }
        };
        for (const village of tribe?.ownVillages || []) appendOptions(village, true);
        if (tribe?.allyId === settings.allyId) {
            for (const village of tribe.tribeVillages || []) appendOptions(village, false);
        }
        const bySendAt = (a, b) => a.sendAt - b.sendAt;
        return { own: own.sort(bySendAt), others: others.sort(bySendAt) };
    }

    function buildClipboardText(attack, options) {
        const byPlayer = new Map();
        for (const option of options) {
            if (!byPlayer.has(option.village.player)) byPlayer.set(option.village.player, []);
            byPlayer.get(option.village.player).push(option);
        }
        const blocks = [...byPlayer].map(([playerId, list]) => [
            `@${tribe.players[playerId]}`,
            ...list.map(({ village, unit, sendAt }) =>
                `[${village.x}|${village.y}](<${location.origin}/game.php?&village=${village.id}&screen=place&target=${attack.targetId}>) -> Abschicken um: ${formatTime(sendAt)} (${unit.name} LZ)`)
        ].join("\n"));
        return [
            `**TABSUCHE**\n**Ziel**: ${attack.target.x}|${attack.target.y}\n**Ankunft**: ${formatDateTime(attack.arrival)}`,
            ...blocks
        ].join("\n\n");
    }

    async function copyText(text) {
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            const area = document.createElement("textarea");
            area.value = text;
            document.body.appendChild(area);
            area.select();
            const copied = document.execCommand("copy");
            area.remove();
            if (!copied) {
                UI.ErrorMessage("Kopieren nicht möglich.");
                return;
            }
        }
        UI.SuccessMessage("In die Zwischenablage kopiert.");
    }

    const unitIcon = unit => `<img src="/graphic/unit/unit_${unit.id}.png" alt="${unit.name}" title="${unit.name}">`;
    const trashIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="18" height="18" aria-hidden="true"><path d="M212.333714 336.603429h26.587429l55.917714 514.633142a29.513143 29.513143 0 0 0 29.147429 26.477715h376.100571a29.513143 29.513143 0 0 0 29.147429-26.477715l55.954285-514.633142h26.550858A29.586286 29.586286 0 0 0 841.142857 306.834286c0-16.420571-13.165714-29.732571-29.403428-29.732572h-146.980572V176.054857c0-16.457143-13.165714-29.769143-29.403428-29.769143h-246.710858a29.586286 29.586286 0 0 0-29.403428 29.769143v101.12H212.260571A29.586286 29.586286 0 0 0 182.857143 306.944a29.696 29.696 0 0 0 29.476571 29.659429z m205.641143-130.816h187.977143V277.211429h-187.977143V205.787429z m-29.330286 130.816h337.444572l-52.297143 481.609142H350.354286L298.057143 336.603429h90.587428z m5.961143 400.676571l-23.515428-303.213714a29.622857 29.622857 0 0 1 26.989714-31.963429c16.237714-1.316571 30.317714 10.971429 31.597714 27.282286l23.515429 303.213714a29.622857 29.622857 0 0 1-26.989714 31.963429c-0.804571 0.073143-1.536 0.073143-2.340572 0.073143a29.366857 29.366857 0 0 1-29.257143-27.355429z m93.878857-2.304v-303.213714c0-16.457143 13.165714-29.769143 29.403429-29.769143 16.237714 0 29.403429 13.348571 29.403429 29.769143v303.213714c0 16.457143-13.165714 29.769143-29.403429 29.769143a29.586286 29.586286 0 0 1-29.403429-29.769143z m94.134858-2.304l23.515428-303.286857a29.513143 29.513143 0 0 1 31.561143-27.282286 29.622857 29.622857 0 0 1 26.989714 31.963429l-23.515428 303.177143a29.476571 29.476571 0 0 1-29.257143 27.428571c-0.768 0-1.499429 0-2.304-0.109714a29.513143 29.513143 0 0 1-26.989714-31.890286z" fill="#af281d"/></svg>';
    const addIcon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-102.4 -102.4 1228.8 1228.8" width="24" height="24" aria-hidden="true"><path d="M144.3 512c0 203.07 164.62 367.7 367.7 367.7S879.7 715.08 879.7 512 715.08 144.3 512 144.3 144.3 308.92 144.3 512z" fill="#00a800"/><path d="M313 472h398v80H313z" fill="#ffffff"/><path d="M472 313h80v398h-80z" fill="#ffffff"/></svg>';
    const noOption = '<span class="itf-none" title="Keine Möglichkeit">✖</span>';
    const tabbedIcon = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 1024 1024" aria-label="Getabbt"><path d="M426.86 758.68L192.07 523.89l56.57-56.57 178.22 178.23L791.01 281.4l56.57 56.57-420.72 420.71z" fill="#2e9e2e"/></svg>';

    function gameUrl(villageId, query) {
        const sitter = new URLSearchParams(location.search).get("t");
        return `/game.php?${sitter ? `t=${encodeURIComponent(sitter)}&` : ""}village=${villageId}&${query}`;
    }

    const style = document.createElement("style");
    style.textContent = `
        #itf-panel, #itf-panel * { box-sizing: border-box; }
        #itf-panel { position: fixed; left: 0; top: 22%; width: 628px; height: 62vh; max-width: 100vw; max-height: calc(100vh - 8px); z-index: 12000;
            display: flex; flex-direction: column; background: #f4e4bc; border: 2px solid #7d510f; border-left: 0;
            border-radius: 0 6px 6px 0; box-shadow: 2px 0 8px rgba(0,0,0,.4); font-family: Verdana, Arial, sans-serif; font-size: 11px; line-height: normal; text-align: left; }
        #itf-panel.itf-collapsed { width: auto; height: auto; }
        #itf-panel.itf-collapsed .itf-controls, #itf-panel.itf-collapsed .itf-body, #itf-panel.itf-collapsed .itf-status { display: none; }
        .itf-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 8px;
            background: #c1a264; font-weight: bold; cursor: pointer; }
        .itf-title-left { display: flex; align-items: center; gap: 7px; min-width: 0; }
        .itf-title-name { white-space: nowrap; }
        .itf-title-actions { display: flex; align-items: center; align-self: stretch; gap: 4px; }
        #itf-panel .itf-reset { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; min-height: 24px; padding: 3px; border: 0; background: transparent !important; color: #d32f2f; position: relative; z-index: 3; pointer-events: auto; }
        #itf-panel .itf-toggle { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 24px; line-height: 24px; }
        #itf-panel .itf-power { width: 28px; height: 14px; min-height: 14px; padding: 0; margin: 0; border: 0; background: transparent !important; cursor: pointer; box-shadow: none; }
        #itf-panel .itf-power-track { display: block; width: 28px; height: 14px; border: 1px solid #4f4f4f; border-radius: 7px; background: #777; padding: 1px; box-sizing: border-box; }
        #itf-panel .itf-power-knob { display: block; width: 10px; height: 10px; border-radius: 50%; background: #fff; transition: transform .12s ease; }
        #itf-panel .itf-power.itf-on .itf-power-track { background: #2e9e2e !important; border-color: #145b14 !important; }
        #itf-panel .itf-power.itf-off .itf-power-track { background: #d32f2f !important; border-color: #7a1818 !important; }
        .itf-power.itf-on .itf-power-knob { transform: translateX(14px); }
        .itf-auto-status { display: flex; align-items: center; gap: 4px; white-space: nowrap; }
        .itf-auto-dot { width: 8px; height: 8px; border-radius: 50%; border: 1px solid #333; }
        .itf-auto-dot.itf-on { background: #2e9e2e; }
        .itf-auto-dot.itf-off { background: #d32f2f; }
        .itf-controls { display: grid; gap: 4px; padding: 5px 8px; }
        .itf-controls-row { display: grid; align-items: center; width: 100%; }
        .itf-controls-row.first-info { grid-template-columns: 25% 75%; column-gap: 0; }
        .itf-controls-row.fetch-row { grid-template-columns: repeat(4, minmax(0, 1fr)); column-gap: 0; }
        .itf-controls-row.first-info > *, .itf-controls-row.fetch-row > * { min-width: 0; height: 22px; display: flex; align-items: center; gap: 2px; overflow: hidden; padding: 0 2px; white-space: nowrap; }
        .itf-controls-row.fetch-row > :first-child { padding-left: 0; }
        .itf-controls-row.first-info > * + *, .itf-controls-row.fetch-row > * + * { border-left: 1px solid #9d7a3e; }
        .itf-controls-row.fetch-row > :last-child { border-right: 0; }
        .itf-controls-row input[type="text"] { width: 42px; }
        #itf-panel .itf-controls-row input[type="number"] { width: 48px !important; min-width: 48px; max-width: 48px; }
        #itf-panel .itf-send-window { margin-right: 1px; }
        .itf-controls-row select { width: 50px; max-width: 50px; }
        .itf-controls-row:first-child > :first-child { padding-left: 0; }
        .itf-controls-row:first-child > :last-child { border-right: 0; padding-right: 0; }
        .itf-controls-row.submenu-row { grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 8px; border-top: 1px solid #9d7a3e; padding-top: 4px; }
        .itf-controls input[type="text"] { width: 50px; }
        .itf-units, .itf-ignore { position: relative; }
        .itf-units, .itf-ignore { position: relative; }
        .itf-units summary, .itf-ignore summary { cursor: pointer; }
        .itf-units > div { position: absolute; z-index: 2; left: 0; min-width: 155px; width: 155px; box-sizing: border-box; padding: 5px;
            background: #fff5da; border: 1px solid #7d510f; }
        .itf-units table { width: 140px; table-layout: fixed; border-collapse: collapse; }
        .itf-units table tr { height: 24px; }
        .itf-units table td { height: 24px; padding: 2px 0; border-bottom: 1px solid #c1a264; box-sizing: border-box; white-space: nowrap; }
        .itf-units table tr:last-child td { border-bottom: 0; }
        .itf-units table td:nth-child(1) { width: 24px; text-align: center; }
        .itf-units table td:nth-child(2) { width: 24px; text-align: center; }
        .itf-units table td:nth-child(3) { width: 92px; overflow: hidden; text-overflow: ellipsis; }
        .itf-units table img { display: block; width: 14px; height: 14px; margin: 0 auto; }
        .itf-ignore > div { position: absolute; z-index: 3; left: 0; width: 258px; max-height: 220px; overflow: auto;
            padding: 5px; background: #fff5da; border: 1px solid #7d510f; }
        .itf-ignore-table { width: 246px; table-layout: fixed; border-collapse: collapse; }
        .itf-ignore-table th, .itf-ignore-table td { height: 28px; padding: 2px 4px; border-bottom: 1px solid #c1a264; box-sizing: border-box; }
        .itf-ignore-table tbody tr:last-child td { border-bottom: 0; }
        .itf-ignore-table th:nth-child(1), .itf-ignore-table td:nth-child(1) { width: 82px; }
        .itf-ignore-table th:nth-child(2), .itf-ignore-table td:nth-child(2) { width: 124px; }
        .itf-ignore-table th:nth-child(3), .itf-ignore-table td:nth-child(3) { width: 40px; text-align: center; border-left: 1px solid #9d7a3e; padding-left: 8px; padding-right: 8px; }
        .itf-ignore-table input { width: 100%; min-width: 0; box-sizing: border-box; }
        .itf-ignore-table td:nth-child(2) input { width: 116px !important; }
        .itf-ignore-table .itf-ignore-add { width: 24px; height: 24px; padding: 0; border: 0; background: transparent; }
        .itf-status { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 8px; padding: 4px 8px; border-top: 1px solid #9d7a3e; background: #ead99f; color: #603000; }
        .itf-status-left { text-align: left; white-space: nowrap; }
        .itf-status-right { display: flex; align-items: center; justify-content: flex-end; gap: 5px; white-space: nowrap; }
        .itf-fetch { min-height: 22px; padding: 1px 5px; font-size: 10px; white-space: nowrap; }
        .itf-body { flex: 1; min-height: 0; overflow: auto; }
        .itf-body table { width: 100%; border-collapse: collapse; }
        .itf-body table { table-layout: fixed; }
        #itf-panel .itf-body th { position: sticky; top: 0; z-index: 1; height: 30px; background: #c1a264; padding: 3px 4px; text-align: center; vertical-align: middle; white-space: nowrap; overflow: visible; text-overflow: clip; font-family: Verdana, Arial, sans-serif; font-size: 11px; font-weight: bold; line-height: 24px; }
        #itf-panel .itf-body td { height: 34px; padding: 3px 4px; text-align: center; vertical-align: middle; border-bottom: 1px solid #c1a264; font-family: Verdana, Arial, sans-serif; font-size: 11px; }
        .itf-body th:nth-child(1), .itf-body td:nth-child(1) { width: 42px; min-width: 42px; text-align: center; }
        .itf-body th:nth-child(2), .itf-body td:nth-child(2) { width: 38px; text-align: center; }
        .itf-body th:nth-child(3), .itf-body td:nth-child(3) { width: 62px; white-space: nowrap; }
        .itf-body th:nth-child(4), .itf-body td:nth-child(4) { width: 56px; text-align: center; }
        .itf-body th:nth-child(6), .itf-body td:nth-child(6) { width: 110px; white-space: nowrap; }
        #itf-panel .itf-body th:nth-child(6) { text-align: center; }
        #itf-panel .itf-body td:nth-child(6) { height: 34px; padding: 3px 4px; text-align: center; vertical-align: middle; }
        #itf-panel .itf-body td:nth-child(6) .itf-copy, #itf-panel .itf-body td:nth-child(6) .itf-none {
            display: inline-flex; align-items: center; justify-content: center; margin: 0 auto;
        }
        .itf-body th:nth-child(7), .itf-body td:nth-child(7) { width: 92px; text-align: center; vertical-align: middle; }
        #itf-panel .itf-body td:nth-child(7) { height: 34px; padding: 3px 4px; text-align: center; vertical-align: middle; }
        #itf-panel .itf-body td:nth-child(7) .itf-train-icons { display: inline-flex; align-items: center; justify-content: center; gap: 6px; vertical-align: middle; }
        #itf-panel .itf-body td:nth-child(7) .itf-train-icons img { width: 14px; height: 14px; }
        #itf-panel .itf-body td:nth-child(7) .itf-fake-train { display: inline-flex; align-items: center; justify-content: center; gap: 3px; white-space: nowrap; }
        #itf-panel .itf-body td:nth-child(7) .itf-fake-train-label { font-size: 9px; line-height: 12px; }
        .itf-body th:nth-child(8), .itf-body td:nth-child(8) { width: 40px; text-align: center; }
        .itf-body td:nth-child(8) { padding: 3px 8px 3px 7px; border-left: 1px solid #9d7a3e; }
        #itf-panel .itf-body th:nth-child(8) { border-left: 1px solid #9d7a3e; text-align: center !important; vertical-align: middle !important; }
        #itf-panel .itf-body td:nth-child(8) { display: table-cell; text-align: center !important; vertical-align: middle !important; }
        #itf-panel .itf-body td:nth-child(8) .itf-delete { display: inline-flex; align-items: center; justify-content: center; margin: 0 auto; }
        .itf-body tbody tr:nth-child(odd) { background: #fff5da; }
        .itf-body tbody tr:nth-child(even) { background: #e3cd94; }
        .itf-dot { display: inline-block; width: 12px; height: 12px; border-radius: 50%; border: 1px solid #333; }
        .itf-options { display: flex; flex-wrap: wrap; gap: 2px; }
        .itf-options a { display: inline-flex; align-items: center; gap: 2px; padding: 1px 3px !important; font-size: 10px !important; }
        #itf-panel .itf-options { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; }
        #itf-panel .itf-options .btn { display: inline-flex; align-items: center; white-space: nowrap; }
        .itf-options img { width: 14px; height: 14px; }
        .itf-none { color: #d32f2f; font-weight: bold; font-size: 14px; }
        #itf-panel .btn, #itf-panel button { height: 24px; margin: 0; padding: 1px 5px; border: 1px solid #9a7437; border-radius: 3px; background: linear-gradient(#fff9e8, #ead6a2) !important; color: #2c1d0b !important; box-shadow: none !important; text-shadow: none !important; font-family: Verdana, Arial, sans-serif !important; font-size: 10px !important; font-weight: normal !important; line-height: 16px; }
        #itf-panel .itf-delete, #itf-panel .itf-ignore-remove, #itf-panel .itf-ignore-add { width: 24px; min-height: 24px; justify-content: center; padding: 0; border: 0; background: transparent !important; }
        .itf-body th:nth-child(8) { font-family: sans-serif; font-size: 16px; font-weight: normal; text-transform: none; }
    `;
    document.head.appendChild(style);

    const panel = document.createElement("div");
    panel.id = "itf-panel";
    panel.innerHTML = `
        <div class="itf-title">
            <div class="itf-title-left">
                <button type="button" class="itf-power" title="Tabfinder ein-/ausschalten" aria-label="Tabfinder ein-/ausschalten"><span class="itf-power-track"><span class="itf-power-knob"></span></span></button>
                <span class="itf-title-name">Tabfinder /</span>
                <span class="itf-auto-status"><span class="itf-auto-dot"></span> Auto Fetch</span>
                <span class="itf-count"></span>
            </div>
            <div class="itf-title-actions">
                <button type="button" class="itf-reset" title="Tabelle zurücksetzen" aria-label="Tabelle zurücksetzen">
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1920" width="14" height="14" aria-hidden="true"><path d="M960 0v213.333c411.627 0 746.667 334.934 746.667 746.667S1371.627 1706.667 960 1706.667 213.333 1371.733 213.333 960c0-197.013 78.4-382.507 213.334-520.747v254.08H640V106.667H53.333V320h191.04C88.64 494.08 0 720.96 0 960c0 529.28 430.613 960 960 960s960-430.72 960-960S1489.387 0 960 0" fill="#d32f2f" fill-rule="evenodd"/></svg>
                </button>
                <span class="itf-toggle"></span>
            </div>
        </div>
        <div class="itf-controls">
            <div class="itf-controls-row first-info">
                <label>Stammes-ID <input type="text" inputmode="numeric" class="itf-ally"></label>
                <div class="itf-tribe-info"></div>
            </div>
            <div class="itf-controls-row fetch-row">
                <label title="Lädt die Angriffsübersicht im Hintergrund">Auto Fetch <select class="itf-refresh" title="Lädt die Angriffsübersicht im Hintergrund"><option value="0">aus</option><option value="1">1s</option><option value="2">2s</option><option value="5">5s</option><option value="10">10s</option><option value="15">15s</option></select></label>
                <label title="Maximaler Zeitversatz zwischen Abschickzeitpunkt des Angriffs und Abschickzeitpunkt des Tabs">Zeit bis Tab <input type="number" min="1" step="1" inputmode="numeric" class="itf-send-window" title="Maximaler Zeitversatz zwischen Abschickzeitpunkt des Angriffs und Abschickzeitpunkt des Tabs"> Min</label>
                <label title="Maximale Anzahl eigener Tabs. Immer sortiert nach frühstem Abschickzeitpunkt">Eigene Tabs <input type="number" min="1" step="1" inputmode="numeric" class="itf-max-own-tabs" title="Maximale Anzahl eigener Tabs. Immer sortiert nach frühstem Abschickzeitpunkt"></label>
                <label title="Ab welcher Kritikalität Angriffe in der Tab Tabelle erscheinen sollen">Ab Krit. <select class="itf-level" title="Ab welcher Kritikalität Angriffe in der Tab Tabelle erscheinen sollen">
                    ${LEVELS.map((level, index) => `<option value="${index}">${level.name}</option>`).join("")}
                </select></label>
            </div>
            <div class="itf-controls-row submenu-row">
                <details class="itf-units"><summary>Laufzeiten für Tab beachten</summary><div>
                    <table><tbody>
                    ${UNITS.filter(unit => unit.tab !== false).map(unit => `<tr><td><input type="checkbox" value="${unit.id}" title="${unit.name}"></td><td>${unitIcon(unit)}</td><td title="${unit.name}">${unit.name}</td></tr>`).join("")}
                    </tbody></table>
                </div></details>
                <details class="itf-ignore"><summary>Angriffe von Stamm / Spieler ignorieren</summary><div>
                    <table class="itf-ignore-table"><tbody>
                        <tr><td><input type="text" inputmode="numeric" class="itf-ignore-key" placeholder="ID"></td>
                            <td><input type="text" class="itf-ignore-value" placeholder="Bezeichnung"></td>
                            <td><button type="button" class="btn itf-ignore-add" title="Eintrag hinzufügen" aria-label="Eintrag hinzufügen">${addIcon}</button></td></tr>
                    </tbody></table>
                    <div class="itf-ignore-list"></div>
                </div></details>
            </div>
        </div>
        <div class="itf-status">
            <div class="itf-status-left"><span>Übersicht manuell fetchen:</span> <button type="button" class="btn itf-fetch">Fetch</button></div>
            <div class="itf-status-right"><span class="itf-fetch-countdown"></span></div>
        </div>
        <div class="itf-body"><table>
            <thead><tr><th>#</th><th>Krit.</th><th>Ziel</th><th>Laufzeit</th><th>Eigene Tabs</th><th>Stammes Tabs</th><th>Train?</th><th>X</th></tr></thead>
            <tbody></tbody>
        </table></div>
    `;
    document.body.appendChild(panel);

    const find = selector => panel.querySelector(selector);
    const tbody = find(".itf-body tbody");
    let lastHtml = "";

    find(".itf-power").classList.add(settings.active ? "itf-on" : "itf-off");
    find(".itf-power").setAttribute("aria-pressed", String(settings.active));
    find(".itf-auto-dot").classList.add(settings.refresh > 0 ? "itf-on" : "itf-off");
    find(".itf-toggle").textContent = settings.collapsed ? "▲" : "▼";

    function render() {
        panel.classList.toggle("itf-collapsed", settings.collapsed);
        find(".itf-power").classList.toggle("itf-on", settings.active);
        find(".itf-power").classList.toggle("itf-off", !settings.active);
        find(".itf-power").setAttribute("aria-pressed", String(settings.active));
        find(".itf-auto-dot").classList.toggle("itf-on", settings.refresh > 0);
        find(".itf-auto-dot").classList.toggle("itf-off", settings.refresh === 0);
        find(".itf-toggle").textContent = settings.collapsed ? "▲" : "▼";

        const seconds = new Map();
        for (const attack of attacks.values()) {
            const key = `${attack.targetId}_${Math.floor(attack.arrival / 1000)}`;
            seconds.set(key, (seconds.get(key) || 0) + (attack.rawCount || 1));
        }
        const allAttacks = [...attacks.values()];
        const visible = allAttacks
            .filter(attack => !attack.baseline)
            .filter(attack => !isAttachedNobleAttack(attack, allAttacks))
            .map(attack => ({ attack, level: getLevel(attack, seconds) }))
            .filter(entry => entry.level >= settings.level)
            .sort((a, b) => b.attack.discoveryOrder - a.attack.discoveryOrder);

        find(".itf-count").textContent = `(${visible.length} ${visible.length === 1 ? "Tab in der Liste" : "Tabs in der Liste"})`;
        const tribeInfo = tribe && tribe.allyId === settings.allyId
            ? `Stamm: ${Object.keys(tribe.players).length} Spieler, ${tribe.villages.length} Dörfer (${new Date(tribe.fetchedAt).toLocaleTimeString("de-DE")})`
            : "Stammesdaten fehlen noch";
        const tribeFetchedAt = tribe?.fetchedAt ? new Date(tribe.fetchedAt).toLocaleString("de-DE", {
            day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit"
        }) : "noch nicht geladen";
        const tribeName = tribe?.allyTag || tribe?.allyName || (settings.allyId ? `Stamm ${settings.allyId}` : "Eigene Dörfer");
        find(".itf-tribe-info").textContent = `${tribeName}: ${Object.keys(tribe?.players || {}).length} Spieler, ${tribe?.villages?.length || 0} Dörfer (${tribeFetchedAt})`;
        if (!settings.active) {
            find(".itf-fetch-countdown").textContent = "Letzter / Nächster Fetch: pausiert";
            find(".itf-fetch-countdown").title = "Skript ist inaktiv";
            return;
        } else {
            const secondsSinceFetch = Math.max(0, Math.floor((Date.now() - lastSync.at) / 1000));
            const secondsUntilFetch = settings.refresh > 0 && nextAutoFetchAt !== null
                ? Math.max(0, (nextAutoFetchAt - Date.now()) / 1000)
                : 0;
            find(".itf-fetch-countdown").textContent = `Letzter / Nächster Fetch: vor ${secondsSinceFetch}s / in ${secondsUntilFetch}s`;
            find(".itf-fetch-countdown").title = "Letzter / Nächster";
        }
        find(".itf-fetch-countdown").title = "Letzter / Nächster";
        if (settings.collapsed) return;

        const html = visible.map(({ attack, level }, index) => {
            const { own, others } = findOptions(attack);
            const ownButtons = own.slice(0, settings.maxOwnTabs).map(({ village, unit, sendAt }) =>
                `<a class="btn itf-self" target="_blank" rel="noopener" ` +
                `data-arrival="${escapeHtml(formatArrivalText(attack.arrival))}" ` +
                `href="${escapeHtml(gameUrl(village.id, `screen=place&target=${attack.targetId}`))}" ` +
                `title="${village.x}|${village.y} – ${unit.name} um ${formatTime(sendAt)}">${unitIcon(unit)}${formatTime(sendAt)}</a>`
            ).join("") || noOption;
            const players = new Set(others.map(option => option.village.player)).size;
            const tribeButton = others.length
                ? `<button type="button" class="btn itf-copy" data-id="${escapeHtml(attack.id)}" title="${players} Spieler, ${others.length} Möglichkeiten">Kopieren (${others.length})</button>`
                : noOption;
            const trainStatus = getTrainStatus(attack);
            const catapultUnit = { id: "catapult", name: "Katapult", speed: 30, label: /catapult|katapult/i };
            const secondTrainIcon = trainStatus.noble
                ? `<span title="AGs angehängt">${unitIcon(UNITS.find(unit => unit.id === "snob") || UNITS[UNITS.length - 1])}</span>`
                : trainStatus.fake
                    ? `<span class="itf-fake-train" title="Fake Train angehängt">${unitIcon(catapultUnit)}<span class="itf-fake-train-label">Fake Train</span></span>`
                    : '<span title="Keine AGs angehängt" class="itf-none">✖</span>';
            const trainIcon =
                `<span title="${trainStatus.tabbed ? "Getabbt" : "Nicht getabbt"}">${trainStatus.tabbed ? tabbedIcon : '<span class="itf-none">✖</span>'}</span>` +
                secondTrainIcon;
            return `<tr>
                <td>${index + 1}</td>
                <td><span class="itf-dot" style="background:${LEVELS[level].color}" title="${LEVELS[level].name}"></span></td>
                <td><a href="${escapeHtml(gameUrl(game_data.village.id, `screen=info_village&id=${attack.targetId}`))}" ` +
                `target="_blank" rel="noopener" title="Ankunft ${formatDateTime(attack.arrival)}">${attack.target.x}|${attack.target.y}</a></td>
                <td>${unitIcon(UNITS[attack.unit])}</td>
                <td><div class="itf-options">${ownButtons}</div></td>
                <td>${tribeButton}</td>
                <td><div class="itf-train-icons">${trainIcon}</div></td>
                <td><button type="button" class="btn itf-delete" data-id="${escapeHtml(attack.id)}" title="Angriff ignorieren" aria-label="Angriff ignorieren">${trashIcon}</button></td>
            </tr>`;
        }).join("");

        console.log("[Incs Tabfinder] Render-Tbody", visible.length, html.slice(0, 80));
        tbody.innerHTML = html;
        lastHtml = html;
    }

    function tick() {
        if (!settings.active) {
            const count = attacks.size;
            find(".itf-count").textContent = `(${count} ${count === 1 ? "Tab in der Liste" : "Tabs in der Liste"})`;
            find(".itf-fetch-countdown").textContent = "Letzter / Nächster Fetch: pausiert";
            find(".itf-fetch-countdown").title = "Skript ist inaktiv";
            return;
        }
        console.log("[Incs Tabfinder] Berechnung gestartet.");
        const now = serverNow();
        for (const [id, attack] of attacks) {
            if (attack.arrival < now || now >= (attack.calculatedUntil || attack.arrival)) {
                attacks.delete(id);
                if (attack.arrival < now) lastSync.arrived++;
            } else if (isIgnoredAttack(attack)) {
                attacks.delete(id);
            }
        }
        updateTribe();
        needsFetch();
        savePanelState();
        render();
        console.log("[Incs Tabfinder] Berechnung beendet.");
    }

    function saveSettings() {
        save("settings", settings);
        savePanelState();
        render();
    }

    find(".itf-title").addEventListener("pointerdown", event => {
        if (event.target.closest(".itf-toggle, .itf-power, .itf-reset")) return;
        const title = event.currentTarget;
        const rect = panel.getBoundingClientRect();
        const startX = event.clientX;
        const startY = event.clientY;
        const offsetX = startX - rect.left;
        const offsetY = startY - rect.top;
        let moved = false;
        title.setPointerCapture?.(event.pointerId);

        const move = pointerEvent => {
            if (Math.abs(pointerEvent.clientX - startX) + Math.abs(pointerEvent.clientY - startY) > 3) moved = true;
            if (!moved) return;
            const left = Math.max(0, Math.min(window.innerWidth - panel.offsetWidth, pointerEvent.clientX - offsetX));
            const top = Math.max(0, Math.min(window.innerHeight - panel.offsetHeight, pointerEvent.clientY - offsetY));
            panel.style.left = `${left}px`;
            panel.style.top = `${top}px`;
            settings.position = { left, top };
        };
        const up = () => {
            title.removeEventListener("pointermove", move);
            title.removeEventListener("pointerup", up);
            if (moved) save("settings", settings);
        };
        title.addEventListener("pointermove", move);
        title.addEventListener("pointerup", up);
    });
    find(".itf-power").addEventListener("click", event => {
        event.stopPropagation();
        settings.active = !settings.active;
        if (!settings.active) {
            resetAttackInfo();
            nextAutoFetchAt = null;
        } else {
            resetAttackInfo();
            const startupSnapshot = parseTable(document.querySelector("#incomings_table")) || new Map();
            for (const id of startupSnapshot.keys()) startupAttackIds.add(String(id));
            nextAutoFetchAt = settings.refresh > 0 ? getNextAutoFetchAt() : null;
            fetchAttacks(true);
        }
        saveSettings();
    });
    find(".itf-reset").addEventListener("click", event => {
        event.stopPropagation();
        attacks = new Map();
        lastHtml = "";
        find(".itf-count").textContent = "(0 Tabs in der Liste)";
        render();
    });
    render();
    find(".itf-toggle").addEventListener("click", () => {
        settings.collapsed = !settings.collapsed;
        saveSettings();
    });
    document.addEventListener("click", event => {
        const insideUnits = event.composedPath().includes(panel.querySelector("details.itf-units"));
        const insideIgnore = event.composedPath().includes(panel.querySelector("details.itf-ignore"));
        if (!insideUnits && !insideIgnore) {
            panel.querySelectorAll("details.itf-units[open], details.itf-ignore[open]").forEach(details => {
                details.open = false;
            });
        }
    }, true);
    panel.querySelectorAll("details.itf-units, details.itf-ignore").forEach(details => {
        details.addEventListener("toggle", () => {
            if (!details.open) return;
            panel.querySelectorAll("details.itf-units[open], details.itf-ignore[open]").forEach(other => {
                if (other !== details) other.open = false;
            });
        });
    });
    find(".itf-ally").value = settings.allyId;
    find(".itf-ally").addEventListener("change", event => {
        const value = event.target.value.trim();
        if (value && !/^\d+$/.test(value)) {
            event.target.value = settings.allyId;
            return;
        }
        settings.allyId = value;
        errorText = "";
        saveSettings();
        updateTribe();
    });
    find(".itf-level").value = String(settings.level);
    find(".itf-level").addEventListener("change", event => {
        settings.level = Number(event.target.value);
        saveSettings();
    });
    find(".itf-max-own-tabs").value = String(settings.maxOwnTabs);
    find(".itf-max-own-tabs").addEventListener("change", event => {
        const value = Number.parseInt(event.target.value, 10);
        if (!Number.isInteger(value) || value < 1) {
            event.target.value = String(settings.maxOwnTabs);
            return;
        }
        settings.maxOwnTabs = value;
        saveSettings();
    });
    find(".itf-refresh").value = String(settings.refresh);
    find(".itf-refresh").addEventListener("change", event => {
        settings.refresh = Number(event.target.value);
        nextAutoFetchAt = settings.refresh > 0 ? getNextAutoFetchAt() : null;
        saveSettings();
    });
    find(".itf-fetch").addEventListener("click", () => {
        fetchAttacks();
    });
    find(".itf-send-window").value = String(settings.sendWindow);
    find(".itf-send-window").addEventListener("change", event => {
        const value = Number.parseInt(event.target.value, 10);
        if (!Number.isInteger(value) || value < 1) {
            event.target.value = String(settings.sendWindow);
            return;
        }
        settings.sendWindow = value;
        for (const attack of attacks.values()) attack.calculatedUntil = attack.calculatedAt + value * 60 * 1000;
        saveSettings();
    });
    panel.querySelectorAll(".itf-units input").forEach(checkbox => {
        checkbox.checked = settings.units.includes(checkbox.value);
        checkbox.addEventListener("change", () => {
            settings.units = [...panel.querySelectorAll(".itf-units input:checked")].map(input => input.value);
            saveSettings();
        });
    });
    function renderIgnoreList() {
        find(".itf-ignore-list").innerHTML = `<table class="itf-ignore-table"><tbody>` + settings.ignored.map((entry, index) =>
            `<tr><td>${escapeHtml(entry.key)}</td><td>${escapeHtml(entry.value || "")}</td>` +
            `<td><button type="button" class="btn itf-ignore-remove" data-index="${index}" title="Eintrag entfernen" aria-label="Eintrag entfernen">${trashIcon}</button></td></tr>`
        ).join("") + `</tbody></table>`;
    }

    find(".itf-ignore-add").addEventListener("click", () => {
        const key = find(".itf-ignore-key").value.trim();
        const value = find(".itf-ignore-value").value.trim();
        if (!/^\d+$/.test(key) || settings.ignored.some(entry => entry.key === key)) {
            UI.ErrorMessage("Bitte eine numerische, noch nicht vorhandene ID eingeben.");
            return;
        }
        settings.ignored.push({ key, value });
        save("ignored", settings.ignored);
        saveSettings();
        find(".itf-ignore-key").value = "";
        find(".itf-ignore-value").value = "";
        renderIgnoreList();
    });
    find(".itf-ignore-list").addEventListener("click", event => {
        const button = event.target.closest(".itf-ignore-remove");
        if (!button) return;
        settings.ignored.splice(Number(button.dataset.index), 1);
        save("ignored", settings.ignored);
        saveSettings();
        renderIgnoreList();
    });
    renderIgnoreList();

    tbody.addEventListener("click", event => {
        const copyButton = event.target.closest(".itf-copy");
        const attack = copyButton && attacks.get(copyButton.dataset.id);
        if (attack) {
            const { others } = findOptions(attack);
            if (others.length) copyText(buildClipboardText(attack, others));
            return;
        }
        const deleteButton = event.target.closest(".itf-delete");
        if (deleteButton) {
            const id = String(deleteButton.dataset.id);
            if (!settings.ignoredIds.includes(id)) settings.ignoredIds.push(id);
            save("ignoredIds", settings.ignoredIds);
            attacks.delete(id);
            lastHtml = "";
            saveSettings();
        }
    });

    if (settings.position && Number.isFinite(Number(settings.position.left)) && Number.isFinite(Number(settings.position.top))) {
        panel.style.left = `${Number(settings.position.left)}px`;
        panel.style.top = `${Number(settings.position.top)}px`;
    }

    if (settings.active) {
        loadPanelState();
    } else {
        resetAttackInfo();
    }
    const startupTable = document.querySelector("#incomings_table");
    const startupSnapshot = parseTable(startupTable) || new Map();
    supports = parseSupportTable(startupTable);
    reconcilePanelBaseline(startupSnapshot);
    for (const id of startupSnapshot.keys()) startupAttackIds.add(String(id));
    tick();
    fetchAttacks(true);
    setInterval(tick, 5000);

    const counter = document.querySelector("#incomings_amount");
    if (counter) {
        new MutationObserver(() => queueAttackFetch("Angriffszähler-Mutation")).observe(
            counter,
            { childList: true, characterData: true, subtree: true }
        );
    }
    const supportCounter = document.querySelector("#supports_amount");
    if (supportCounter) {
        new MutationObserver(() => queueAttackFetch("Unterstützungscounter-Mutation")).observe(
            supportCounter,
            { childList: true, characterData: true, subtree: true }
        );
    }
})();
