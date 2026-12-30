// ==UserScript==
// @name         Incs: Tabfinder
// @namespace    strichmaennchen.tampermonkey.incs-tabfinder
// @version      1.0.0
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Incs_Tabfinder.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Incs_Tabfinder.user.js
// @description  Sidepanel mit Tab-Möglichkeiten aus eigenen und Stammesdörfern für eingehende Angriffe.
// @match        https://*.die-staemme.de/game.php*screen=overview_villages*mode=incomings*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(() => {
    "use strict";

    // Minuten pro Feld, aufsteigend sortiert
    const UNITS = [
        { id: "spy", name: "Späher", speed: 9, label: /späh|\bspy\b/i },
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
    const SEND_WINDOW = 5 * 60 * 1000;
    const TRIBE_MAX_AGE = 60 * 60 * 1000;
    const TRIBE_RETRY = 5 * 60 * 1000;
    const MIN_FETCH_GAP = 20 * 1000;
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
        units: UNITS.map(unit => unit.id),
        refresh: 60,
        collapsed: false,
        ...load("settings", {})
    };
    if (settings.allyId === "0") settings.allyId = "";

    let attacks = new Map();
    let tribe = load("tribe", null);
    let tribeLoading = false;
    let fetching = false;
    let blocked = false;
    let errorText = "";
    let lastSync = { at: Date.now(), counter: readCounter(), arrived: 0 };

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
    const escapeHtml = text => String(text).replace(/[&<>"]/g,
        char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[char]));

    function readCounter() {
        const value = Number.parseInt(document.querySelector("#incomings_amount")?.textContent, 10);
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

    function detectUnit(origin, target, arrival, label, known) {
        const remaining = arrival - serverNow();
        let index = UNITS.findIndex(unit => travelTime(origin, target, unit) + 1000 >= remaining);
        if (index < 0) index = UNITS.length - 1;
        // Spätere Schätzungen können nur zu schnell ausfallen, daher zählt die langsamste.
        const labelIndex = UNITS.findIndex(unit => unit.label.test(label));
        return Math.max(index, labelIndex, known ?? 0);
    }

    function parseTable(table) {
        if (!table) return null;
        const header = [...table.rows].find(row =>
            [...row.cells].some(cell => cell.textContent.trim() === "Herkunft"));
        if (!header) return null;
        const column = name => [...header.cells].findIndex(cell => cell.textContent.trim() === name);
        const targetColumn = column("Ziel");
        const originColumn = column("Herkunft");
        const arrivalColumn = column("Ankunft");
        if (targetColumn < 0 || originColumn < 0 || arrivalColumn < 0) return null;

        const knownUnits = load("units", {});
        const result = new Map();
        for (const row of table.rows) {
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
            const unit = detectUnit(origin, target, arrival, label, knownUnits[id]);
            result.set(id, { id, target, targetId, arrival, unit });
        }
        return result;
    }

    function applySnapshot(snapshot) {
        attacks = snapshot;
        save("units", Object.fromEntries([...attacks].map(([id, attack]) => [id, attack.unit])));
    }

    async function fetchAttacks() {
        fetching = true;
        const url = new URL(location.href);
        url.searchParams.set("page", "-1");
        url.searchParams.set("subtype", "attacks");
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
            const snapshot = table ? parseTable(table) : new Map();
            if (!snapshot) throw new Error("Angriffstabelle nicht lesbar.");
            applySnapshot(snapshot);
            errorText = "";
        } catch (error) {
            errorText = `Angriffe: ${error.message}`;
        }
        lastSync = { at: Date.now(), counter: readCounter(), arrived: 0 };
        fetching = false;
        render();
    }

    function needsFetch() {
        if (fetching || blocked) return false;
        const age = Date.now() - lastSync.at;
        if (age < MIN_FETCH_GAP) return false;
        const counter = readCounter();
        if (counter !== null && lastSync.counter !== null && counter !== lastSync.counter - lastSync.arrived) return true;
        return settings.refresh > 0 && !document.hidden && age >= settings.refresh * 1000;
    }

    async function fetchRows(file) {
        const response = await fetch(`/map/${file}.txt`, { credentials: "include" });
        if (!response.ok) throw new Error(`${file}.txt: HTTP ${response.status}`);
        return (await response.text()).trim().split("\n").map(line => line.split(","));
    }

    async function updateTribe() {
        const allyId = settings.allyId;
        const playerId = String(game_data.player.id);
        const isCurrent = () => tribe?.allyId === allyId && tribe?.playerId === playerId &&
            Date.now() - tribe.fetchedAt < TRIBE_MAX_AGE;
        if (tribeLoading || blocked || isCurrent()) return;
        // Ein anderer Tab kann die Daten inzwischen geladen haben.
        tribe = load("tribe", tribe);
        const attempt = load("attempt", null);
        if (isCurrent() || (attempt?.allyId === allyId && Date.now() - attempt.at < TRIBE_RETRY)) return;

        tribeLoading = true;
        save("attempt", { allyId, at: Date.now() });
        try {
            const [playerRows, villageRows] = await Promise.all([fetchRows("player"), fetchRows("village")]);
            const players = {};
            for (const [id, name, ally] of playerRows) {
                if ((allyId && ally === allyId) || id === playerId) {
                    players[id] = decodeURIComponent(name.replace(/\+/g, " "));
                }
            }
            const villages = villageRows
                .filter(row => players[row[4]])
                .map(row => ({ id: row[0], x: +row[2], y: +row[3], player: row[4] }));
            tribe = { allyId, playerId, fetchedAt: Date.now(), players, villages };
            save("tribe", tribe);
        } catch (error) {
            errorText = `Stammesdaten: ${error.message}`;
        }
        tribeLoading = false;
        render();
    }

    function getLevel(attack, seconds) {
        const second = Math.floor(attack.arrival / 1000);
        if (UNITS[attack.unit].id === "snob" || seconds.get(`${attack.targetId}_${second}`) > 1) return 2;
        return seconds.has(`${attack.targetId}_${second - 1}`) ? 1 : 0;
    }

    function findOptions(attack) {
        const now = serverNow();
        const arrival = Math.floor(attack.arrival / 1000) * 1000;
        const units = UNITS.filter(unit => settings.units.includes(unit.id));
        const own = [];
        const others = [];
        for (const village of tribe?.villages || []) {
            if (village.id === attack.targetId) continue;
            const isOwn = village.player === tribe.playerId;
            // Nach einem ID-Wechsel dürfen keine Dörfer des alten Stammes erscheinen.
            if (!isOwn && tribe.allyId !== settings.allyId) continue;
            for (const unit of units) {
                const sendAt = arrival - travelTime(village, attack.target, unit);
                if (sendAt < now || sendAt > now + SEND_WINDOW) continue;
                (isOwn ? own : others).push({ village, unit, sendAt });
            }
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
                `[${village.x}|${village.y}](${location.origin}/game.php?&village=${village.id}&screen=place&target=${attack.targetId}) -> Um ${formatTime(sendAt)}` +
                (settings.units.length > 1 ? ` (${unit.name})` : ""))
        ].join("\n"));
        return [
            `Ziel: ${attack.target.x}|${attack.target.y} | Ankunft: ${formatDateTime(attack.arrival)}`,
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
    const noOption = '<span class="itf-none" title="Keine Möglichkeit">✖</span>';

    function gameUrl(villageId, query) {
        const sitter = new URLSearchParams(location.search).get("t");
        return `/game.php?${sitter ? `t=${encodeURIComponent(sitter)}&` : ""}village=${villageId}&${query}`;
    }

    const style = document.createElement("style");
    style.textContent = `
        #itf-panel { position: fixed; left: 0; top: 50%; bottom: 0; width: 480px; max-width: 100vw; z-index: 12000;
            display: flex; flex-direction: column; background: #f4e4bc; border: 2px solid #7d510f; border-left: 0; border-bottom: 0;
            border-radius: 0 6px 0 0; box-shadow: 2px 0 8px rgba(0,0,0,.4); font-size: 11px; text-align: left; }
        #itf-panel.itf-collapsed { width: auto; top: auto; }
        #itf-panel.itf-collapsed .itf-controls, #itf-panel.itf-collapsed .itf-body, #itf-panel.itf-collapsed .itf-status { display: none; }
        .itf-title { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 4px 8px;
            background: #c1a264; font-weight: bold; cursor: pointer; }
        .itf-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 4px 8px; }
        .itf-controls input[type="text"] { width: 50px; }
        .itf-units { position: relative; }
        .itf-units summary { cursor: pointer; }
        .itf-units div { position: absolute; z-index: 2; left: 0; min-width: 110px; padding: 4px 8px; background: #fff5da;
            border: 1px solid #7d510f; }
        .itf-units label { display: flex; align-items: center; gap: 4px; white-space: nowrap; }
        .itf-status { padding: 0 8px 3px; color: #603000; }
        .itf-body { flex: 1; min-height: 0; overflow: auto; }
        .itf-body table { width: 100%; border-collapse: collapse; }
        .itf-body th { position: sticky; top: 0; z-index: 1; background: #c1a264; padding: 3px 4px; text-align: left; }
        .itf-body td { padding: 3px 4px; vertical-align: middle; border-bottom: 1px solid #c1a264; }
        .itf-body tbody tr:nth-child(odd) { background: #fff5da; }
        .itf-body tbody tr:nth-child(even) { background: #e3cd94; }
        .itf-dot { display: inline-block; width: 12px; height: 12px; border-radius: 50%; border: 1px solid #333; }
        .itf-options { display: flex; flex-wrap: wrap; gap: 2px; }
        .itf-options a { display: inline-flex; align-items: center; gap: 2px; padding: 1px 3px !important; font-size: 10px !important; }
        .itf-options img { width: 14px; height: 14px; }
        .itf-none { color: #d32f2f; font-weight: bold; font-size: 14px; }
    `;
    document.head.appendChild(style);

    const panel = document.createElement("div");
    panel.id = "itf-panel";
    panel.innerHTML = `
        <div class="itf-title"><span>Tabfinder <span class="itf-count"></span></span><span class="itf-toggle"></span></div>
        <div class="itf-controls">
            <label>Stammes-ID <input type="text" inputmode="numeric" class="itf-ally"></label>
            <label>Ab <select class="itf-level">
                ${LEVELS.map((level, index) => `<option value="${index}">${level.name}</option>`).join("")}
            </select></label>
            <details class="itf-units"><summary>Laufzeiten</summary><div>
                ${UNITS.map(unit => `<label><input type="checkbox" value="${unit.id}">${unitIcon(unit)} ${unit.name}</label>`).join("")}
            </div></details>
            <label title="Spätestens nach dieser Zeit wird die Übersicht neu geladen">Nachladen <select class="itf-refresh">
                <option value="0">nur bei Änderung</option><option value="30">30s</option><option value="60">60s</option>
                <option value="120">2min</option><option value="300">5min</option>
            </select></label>
        </div>
        <div class="itf-status"></div>
        <div class="itf-body"><table>
            <thead><tr><th>Kritikalität</th><th>Ziel</th><th>Laufzeit</th><th>Selbst</th><th>Stamm</th></tr></thead>
            <tbody></tbody>
        </table></div>
    `;
    document.body.appendChild(panel);

    const find = selector => panel.querySelector(selector);
    const tbody = find("tbody");
    let lastHtml = "";

    function render() {
        panel.classList.toggle("itf-collapsed", settings.collapsed);
        find(".itf-toggle").textContent = settings.collapsed ? "▲" : "▼";

        const seconds = new Map();
        for (const attack of attacks.values()) {
            const key = `${attack.targetId}_${Math.floor(attack.arrival / 1000)}`;
            seconds.set(key, (seconds.get(key) || 0) + 1);
        }
        const visible = [...attacks.values()]
            .map(attack => ({ attack, level: getLevel(attack, seconds) }))
            .filter(entry => entry.level >= settings.level)
            .sort((a, b) => a.attack.arrival - b.attack.arrival);

        find(".itf-count").textContent = `(${visible.length}/${attacks.size})`;
        const tribeInfo = tribe && tribe.allyId === settings.allyId
            ? `Stamm: ${Object.keys(tribe.players).length} Spieler, ${tribe.villages.length} Dörfer (${new Date(tribe.fetchedAt).toLocaleTimeString("de-DE")})`
            : "Stammesdaten fehlen noch";
        find(".itf-status").textContent = `${tribeInfo} | Angriffe: ${new Date(lastSync.at).toLocaleTimeString("de-DE")}` +
            (errorText ? ` | ${errorText}` : "");
        if (settings.collapsed) return;

        const html = visible.map(({ attack, level }) => {
            const { own, others } = findOptions(attack);
            const ownButtons = own.slice(0, 5).map(({ village, unit, sendAt }) =>
                `<a class="btn" target="_blank" rel="noopener" href="${escapeHtml(gameUrl(village.id, `screen=place&target=${attack.targetId}`))}" ` +
                `title="${village.x}|${village.y} – ${unit.name} um ${formatTime(sendAt)}">${unitIcon(unit)}${formatTime(sendAt)}</a>`
            ).join("") || noOption;
            const players = new Set(others.map(option => option.village.player)).size;
            const tribeButton = others.length
                ? `<button type="button" class="btn itf-copy" data-id="${escapeHtml(attack.id)}" title="${players} Spieler, ${others.length} Möglichkeiten">Kopieren (${others.length})</button>`
                : noOption;
            return `<tr>
                <td><span class="itf-dot" style="background:${LEVELS[level].color}" title="${LEVELS[level].name}"></span></td>
                <td><a href="${escapeHtml(gameUrl(game_data.village.id, `screen=info_village&id=${attack.targetId}`))}" ` +
                `title="Ankunft ${formatDateTime(attack.arrival)}">${attack.target.x}|${attack.target.y}</a></td>
                <td>${unitIcon(UNITS[attack.unit])}</td>
                <td><div class="itf-options">${ownButtons}</div></td>
                <td>${tribeButton}</td>
            </tr>`;
        }).join("") || '<tr><td colspan="5">Keine Angriffe.</td></tr>';

        // Unverändertes HTML nicht ersetzen, damit Klicks und Tooltips nicht unterbrochen werden.
        if (html !== lastHtml) {
            tbody.innerHTML = html;
            lastHtml = html;
        }
    }

    function tick() {
        const now = serverNow();
        for (const [id, attack] of attacks) {
            if (attack.arrival < now) {
                attacks.delete(id);
                lastSync.arrived++;
            }
        }
        updateTribe();
        if (needsFetch()) fetchAttacks();
        render();
    }

    function saveSettings() {
        save("settings", settings);
        render();
    }

    find(".itf-title").addEventListener("click", () => {
        settings.collapsed = !settings.collapsed;
        saveSettings();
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
    find(".itf-refresh").value = String(settings.refresh);
    find(".itf-refresh").addEventListener("change", event => {
        settings.refresh = Number(event.target.value);
        saveSettings();
    });
    panel.querySelectorAll(".itf-units input").forEach(checkbox => {
        checkbox.checked = settings.units.includes(checkbox.value);
        checkbox.addEventListener("change", () => {
            settings.units = [...panel.querySelectorAll(".itf-units input:checked")].map(input => input.value);
            saveSettings();
        });
    });
    tbody.addEventListener("click", event => {
        const button = event.target.closest(".itf-copy");
        const attack = button && attacks.get(button.dataset.id);
        if (!attack) return;
        const { others } = findOptions(attack);
        if (others.length) copyText(buildClipboardText(attack, others));
    });

    applySnapshot(parseTable(document.querySelector("#incomings_table")) || new Map());
    tick();
    setInterval(tick, 5000);

    const counter = document.querySelector("#incomings_amount");
    if (counter) {
        new MutationObserver(tick).observe(counter, { childList: true, characterData: true, subtree: true });
    }
})();
