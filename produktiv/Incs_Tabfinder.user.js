// ==UserScript==
// @name         Incs: Tabfinder
// @namespace    strichmaennchen.tampermonkey.incs-tabfinder
// @version      1.2.56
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
            if (attack.arrival < now || isIgnoredAttack(attack)) continue;
            const restored = {
                ...attack,
                ...(current ? current : {}),
                // Ein Reload soll vorhandene Panel-Einträge nicht zur Baseline machen.
                // Das würde sie aus der sichtbaren Liste im Panel ausblenden.
                // Nur neue Befehle aus der aktuellen Übersicht sind Baseline.
                baseline: attack.baseline === true,
                persistent: true,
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
                persistent: false,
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
                attack.persistent = false;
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
                existing.persistent = true;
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

            attack.persistent = true;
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
    const iconSvg = (name, className = "") => {
        const paths = {
            "toggle-on": '<path d="M224 128C118 128 32 214 32 320C32 426 118 512 224 512L416 512C522 512 608 426 608 320C608 214 522 128 416 128L224 128zM416 224C469 224 512 267 512 320C512 373 469 416 416 416C363 416 320 373 320 320C320 267 363 224 416 224z"/>',
            "toggle-off": '<path d="M416 192C486.7 192 544 249.3 544 320C544 390.7 486.7 448 416 448L224 448C153.3 448 96 390.7 96 320C96 249.3 153.3 192 224 192L416 192zM608 320C608 214 522 128 416 128L224 128C118 128 32 214 32 320C32 426 118 512 224 512L416 512C522 512 608 426 608 320zM224 400C268.2 400 304 364.2 304 320C304 275.8 268.2 240 224 240C179.8 240 144 275.8 144 320C144 364.2 179.8 400 224 400z"/>',
            circle: '<path d="M64 320C64 178.6 178.6 64 320 64C461.4 64 576 178.6 576 320C576 461.4 461.4 576 320 576C178.6 576 64 461.4 64 320z"/>',
            "rotate-right": '<path d="M552 256L408 256C398.3 256 389.5 250.2 385.8 241.2C382.1 232.2 384.1 221.9 391 215L437.7 168.3C362.4 109.7 253.4 115 184.2 184.2C109.2 259.2 109.2 380.7 184.2 455.7C259.2 530.7 380.7 530.7 455.7 455.7C463.9 447.5 471.2 438.8 477.6 429.6C487.7 415.1 507.7 411.6 522.2 421.7C536.7 431.8 540.2 451.8 530.1 466.3C521.6 478.5 511.9 490.1 501 501C401 601 238.9 601 139 501C39.1 401 39 239 139 139C233.3 44.7 382.7 39.4 483.3 122.8L535 71C541.9 64.1 552.2 62.1 561.2 65.8C570.2 69.5 576 78.3 576 88L576 232C576 245.3 565.3 256 552 256z"/>',
            "chevron-down": '<path d="M297.4 470.6C309.9 483.1 330.2 483.1 342.7 470.6L534.7 278.6C547.2 266.1 547.2 245.8 534.7 233.3C522.2 220.8 501.9 220.8 489.4 233.3L320 402.7L150.6 233.4C138.1 220.9 117.8 220.9 105.3 233.4C92.8 245.9 92.8 266.2 105.3 278.7L297.3 470.7z"/>',
            "chevron-up": '<path d="M297.4 169.4C309.9 156.9 330.2 156.9 342.7 169.4L534.7 361.4C547.2 373.9 547.2 394.2 534.7 406.7C522.2 419.2 501.9 419.2 489.4 406.7L320 237.3L150.6 406.6C138.1 419.1 117.8 419.1 105.3 406.6C92.8 394.1 92.8 373.8 105.3 361.3L297.3 169.3z"/>',
            "circle-plus": '<path d="M320 576C461.4 576 576 461.4 576 320C576 178.6 461.4 64 320 64C178.6 64 64 178.6 64 320C64 461.4 178.6 576 320 576zM296 408L296 344L232 344C218.7 344 208 333.3 208 320C208 306.7 218.7 296 232 296L296 296L296 232C296 218.7 306.7 208 320 208C333.3 208 344 218.7 344 232L344 296L408 296C421.3 296 432 306.7 432 320C432 333.3 421.3 344 408 344L344 344L344 408C344 421.3 333.3 432 320 432C306.7 432 296 421.3 296 408z"/>',
            trash: '<path d="M232.7 69.9L224 96L128 96C110.3 96 96 110.3 96 128C96 145.7 110.3 160 128 160L512 160C529.7 160 544 145.7 544 128C544 110.3 529.7 96 512 96L416 96L407.3 69.9C402.9 56.8 390.7 48 376.9 48L263.1 48C249.3 48 237.1 56.8 232.7 69.9zM512 208L128 208L149.1 531.1C150.7 556.4 171.7 576 197 576L443 576C468.3 576 489.3 556.4 490.9 531.1L512 208z"/>',
            xmark: '<path d="M183.1 137.4C170.6 124.9 150.3 124.9 137.8 137.4C125.3 149.9 125.3 170.2 137.8 182.7L275.2 320L137.9 457.4C125.4 469.9 125.4 490.2 137.9 502.7C150.4 515.2 170.7 515.2 183.2 502.7L320.5 365.3L457.9 502.6C470.4 515.1 490.7 515.1 503.2 502.6C515.7 490.1 515.7 469.8 503.2 457.3L365.8 320L503.1 182.6C515.6 170.1 515.6 149.8 503.1 137.3C490.6 124.8 470.3 124.8 457.8 137.3L320.5 274.7L183.1 137.4z"/>',
            check: '<path d="M530.8 134.1C545.1 144.5 548.3 164.5 537.9 178.8L281.9 530.8C276.4 538.4 267.9 543.1 258.5 543.9C249.1 544.7 240 541.2 233.4 534.6L105.4 406.6C92.9 394.1 92.9 373.8 105.4 361.3C117.9 348.8 138.2 348.8 150.7 361.3L252.2 462.8L486.2 141.1C496.6 126.8 516.6 123.6 530.9 134z"/>'
        };
        return `<svg class="itf-icon ${className}" viewBox="0 0 640 640" aria-hidden="true" focusable="false" fill="currentColor">${paths[name]}</svg>`;
    };
    const trashIcon = iconSvg("trash");
    const addIcon = iconSvg("circle-plus");
    const noOption = `<span class="itf-none" title="Keine Möglichkeit">${iconSvg("xmark")}</span>`;
    const tabbedIcon = iconSvg("check", "itf-check");

    function gameUrl(villageId, query) {
        const sitter = new URLSearchParams(location.search).get("t");
        return `/game.php?${sitter ? `t=${encodeURIComponent(sitter)}&` : ""}village=${villageId}&${query}`;
    }

    const style = document.createElement("style");
    style.textContent = `
        #itf-panel, #itf-panel * { box-sizing: border-box; }
        #itf-panel .itf-icon { display: inline-block; width: 1em; height: 1em; vertical-align: -0.125em; fill: currentColor; }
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
        #itf-panel .itf-power { width: 24px; height: 24px; min-height: 24px; padding: 0; margin: 0; border: 0; background: transparent !important; cursor: pointer; box-shadow: none; font-size: 22px !important; }
        #itf-panel .itf-power.itf-on { color: #168a16 !important; }
        #itf-panel .itf-power.itf-off { color: #c62828 !important; }
        #itf-panel .itf-power .itf-icon { fill: currentColor; }
        .itf-auto-status { display: flex; align-items: center; gap: 4px; white-space: nowrap; }
        .itf-auto-dot { display: inline-flex; align-items: center; font-size: 10px; }
        .itf-auto-dot.itf-on { color: #168a16; }
        .itf-auto-dot.itf-off { color: #c62828; }
        #itf-panel .itf-auto-dot .itf-icon { fill: currentColor; }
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
        .itf-dot { width: 12px; height: 12px; }
        .itf-options { display: flex; flex-wrap: wrap; gap: 2px; }
        .itf-options a { display: inline-flex; align-items: center; gap: 2px; padding: 1px 3px !important; font-size: 10px !important; }
        #itf-panel .itf-options { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; }
        #itf-panel .itf-options .btn { display: inline-flex; align-items: center; white-space: nowrap; }
        .itf-options img { width: 14px; height: 14px; }
        .itf-none { color: #d32f2f; font-weight: bold; font-size: 14px; }
        .itf-check { color: #2e9e2e; font-size: 16px; width: 16px !important; height: 16px !important; }
        #itf-panel .itf-reset { width: 28px !important; height: 28px !important; min-height: 28px !important; font-size: 18px !important; color: #c62828 !important; }
        #itf-panel .itf-reset .itf-icon { fill: currentColor; }
        #itf-panel .itf-delete, #itf-panel .itf-ignore-remove, #itf-panel .itf-ignore-add {
            width: 28px !important; height: 28px !important; min-height: 28px !important;
            font-size: 18px !important; border: 1px solid transparent; border-radius: 3px;
        }
        #itf-panel .itf-delete .itf-icon,
        #itf-panel .itf-ignore-remove .itf-icon,
        #itf-panel .itf-ignore-add .itf-icon { width: 18px; height: 18px; fill: currentColor; }
        #itf-panel .btn, #itf-panel button { height: 24px; margin: 0; padding: 1px 5px; border: 1px solid #9a7437; border-radius: 3px; background: linear-gradient(#fff9e8, #ead6a2) !important; color: #2c1d0b !important; box-shadow: none !important; text-shadow: none !important; font-family: Verdana, Arial, sans-serif !important; font-size: 10px !important; font-weight: normal !important; line-height: 16px; }
        #itf-panel .itf-delete, #itf-panel .itf-ignore-remove, #itf-panel .itf-ignore-add { width: 24px; min-height: 24px; justify-content: center; padding: 0; border: 0; background: transparent !important; }
        .itf-body th:nth-child(8) { font-family: sans-serif; font-size: 16px; font-weight: normal; text-transform: none; }
        #itf-panel button.itf-delete,
        #itf-panel button.itf-ignore-remove { color: #c62828 !important; border-color: #c62828 !important; }
        #itf-panel button.itf-ignore-add { color: #168a16 !important; border-color: #168a16 !important; }
        #itf-panel button.itf-delete .itf-icon,
        #itf-panel button.itf-ignore-remove .itf-icon { fill: #c62828 !important; }
        #itf-panel button.itf-ignore-add .itf-icon { fill: #168a16 !important; }
        #itf-panel button.itf-delete:hover,
        #itf-panel button.itf-ignore-remove:hover { color: #a01414 !important; background: #ffe4e4 !important; }
        #itf-panel button.itf-ignore-add:hover { color: #0f6e0f !important; background: #e4f4e4 !important; }
    `;
    document.head.appendChild(style);

    const panel = document.createElement("div");
    panel.id = "itf-panel";
    panel.innerHTML = `
        <div class="itf-title">
            <div class="itf-title-left">
                <button type="button" class="itf-power" title="Tabfinder ein-/ausschalten" aria-label="Tabfinder ein-/ausschalten"></button>
                <span class="itf-title-name">Tabfinder /</span>
                <span class="itf-auto-status"><span class="itf-auto-dot">${iconSvg("circle")}</span> Auto Fetch</span>
                <span class="itf-count"></span>
            </div>
            <div class="itf-title-actions">
                <button type="button" class="itf-reset" title="Tabelle zurücksetzen" aria-label="Tabelle zurücksetzen">
                    ${iconSvg("rotate-right")}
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
    find(".itf-power").innerHTML = settings.active ? iconSvg("toggle-on") : iconSvg("toggle-off");
    find(".itf-power").setAttribute("aria-pressed", String(settings.active));
    find(".itf-auto-dot").classList.add(settings.refresh > 0 ? "itf-on" : "itf-off");
    find(".itf-toggle").innerHTML = settings.collapsed ? iconSvg("chevron-down") : iconSvg("chevron-up");

    function render() {
        panel.classList.toggle("itf-collapsed", settings.collapsed);
        find(".itf-power").classList.toggle("itf-on", settings.active);
        find(".itf-power").classList.toggle("itf-off", !settings.active);
        find(".itf-power").innerHTML = settings.active ? iconSvg("toggle-on") : iconSvg("toggle-off");
        find(".itf-power").setAttribute("aria-pressed", String(settings.active));
        find(".itf-auto-dot").classList.toggle("itf-on", settings.refresh > 0);
        find(".itf-auto-dot").classList.toggle("itf-off", settings.refresh === 0);
        find(".itf-toggle").innerHTML = settings.collapsed ? iconSvg("chevron-down") : iconSvg("chevron-up");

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
                    : `<span title="Keine AGs angehängt" class="itf-none">${iconSvg("xmark")}</span>`;
            const tabbedTrainIcon = trainStatus.tabbed
                ? `<span title="Getabbt">${tabbedIcon}</span>`
                : `<span title="Nicht Getabbt" class="itf-none">${iconSvg("xmark")}</span>`;
            const trainIcon = tabbedTrainIcon + secondTrainIcon;
            return `<tr>
                <td>${index + 1}</td>
                <td>${iconSvg("circle", "itf-dot").replace("<svg ", `<svg style="color:${LEVELS[level].color}" title="${LEVELS[level].name}" `)}</td>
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
            if (attack.arrival < now) {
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
        resetAttackInfo();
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
