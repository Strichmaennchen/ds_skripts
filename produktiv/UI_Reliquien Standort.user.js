// ==UserScript==
// @name         UI: Reliquien Standort
// @namespace    reliquienstandort
// @version      1.0.14
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/UI_Reliquien%20Standort.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/UI_Reliquien%20Standort.user.js
// @description  Bestimmt den besten Standort für eine Reliquie mit Bereich 2, 3 oder 4.
// @match        https://*.die-staemme.de/game.php?village=*&screen=relic_*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

(() => {
    "use strict";

    const STORAGE_KEY_RANGE = "reliquienstandort:range";
    const STORAGE_KEY_IGNORE = "reliquienstandort:ignore-equipped";

    function decodeVillageName(name) {
        try {
            return decodeURIComponent(name.replace(/\+/g, " "));
        } catch {
            return name.replace(/\+/g, " ");
        }
    }

    function parseOwnVillages(villageText, playerId) {
        const villages = [];
        for (const line of villageText.trim().split(/\r?\n/)) {
            const fields = line.split(",");
            if (fields.length < 7) continue;

            const id = fields[0].trim();
            const name = decodeVillageName(fields[1]);
            const x = Number(fields[2]);
            const y = Number(fields[3]);
            const ownerId = String(fields[4]);

            if (ownerId === String(playerId) && Number.isFinite(x) && Number.isFinite(y)) {
                villages.push({ id, name, x, y });
            }
        }
        return villages;
    }

    function parseEquippedVillageIds(html) {
        const doc = new DOMParser().parseFromString(html, "text/html");
        const equipped = new Set();

        doc.querySelectorAll("#relic_slots .relic-slot.used").forEach(slot => {
            const slotText = slot.textContent.replace(/\s+/g, " ").trim();
            const locationStart = slotText.indexOf("Standort:");
            if (locationStart === -1) return;

            const locationText = slotText.slice(locationStart);
            const locationMatch = locationText.match(/\((\d+)\|(\d+)\)/);
            if (!locationMatch) return;

            const coordinates = `${locationMatch[1]}|${locationMatch[2]}`;
            equipped.add(coordinates);

            const locationLink = [...slot.querySelectorAll("a[href*='info_village'][href*='id=']")]
                .find(link => link.textContent.replace(/\s+/g, " ").trim().includes(`(${coordinates})`));

            if (locationLink) {
                const villageMatch = locationLink.href.match(/[?&]id=(\d+)/);
                if (villageMatch) equipped.add(villageMatch[1]);
            }
        });

        return equipped;
    }

    async function loadOwnVillages() {
        const playerId = window.game_data?.player?.id;
        if (!playerId) throw new Error("Die Spieler-ID ist nicht verfügbar.");

        const response = await fetch("/map/village.txt", { credentials: "include" });
        if (!response.ok) throw new Error(`Dorfdaten konnten nicht geladen werden (HTTP ${response.status}).`);

        return parseOwnVillages(await response.text(), playerId);
    }

    async function loadEquippedVillageIds() {
        const url = TribalWars.buildURL("GET", "relic_system", { mode: "overview" });
        const response = await fetch(url, { credentials: "include" });
        if (!response.ok) throw new Error(`Reliquienübersicht konnte nicht geladen werden (HTTP ${response.status}).`);

        return parseEquippedVillageIds(await response.text());
    }

    const AREA_9X9 = [
        [0, 0, 0, 0, 4, 0, 0, 0, 0],
        [0, 0, 4, 4, 3, 4, 4, 0, 0],
        [0, 4, 3, 3, 2, 3, 3, 4, 0],
        [0, 4, 3, 2, 2, 2, 3, 4, 0],
        [4, 3, 2, 2, 0, 2, 2, 3, 4],
        [0, 4, 3, 2, 2, 2, 3, 4, 0],
        [0, 4, 3, 3, 2, 3, 3, 4, 0],
        [0, 0, 4, 4, 3, 4, 4, 0, 0],
        [0, 0, 0, 0, 4, 0, 0, 0, 0]
    ];

    function countInRange(center, villages, range) {
        let count = 0;
        for (const village of villages) {
            if (village.id === center.id) continue;

            const dx = village.x - center.x;
            const dy = village.y - center.y;
            const matrixX = dx + 4;
            const matrixY = dy + 4;

            if (matrixX < 0 || matrixX > 8 || matrixY < 0 || matrixY > 8) continue;
            if (AREA_9X9[matrixY][matrixX] > 0 && AREA_9X9[matrixY][matrixX] <= range) count++;
        }
        return count;
    }

    function createVillageLink(village, equipped) {
        const url = TribalWars.buildURL("GET", "relic_system", { village: village.id });
        const link = document.createElement("a");
        link.href = url;
        link.target = "_blank";
        link.rel = "noopener";
        link.textContent = `${village.name} (${village.x}|${village.y})`;
        link.dataset.equipped = equipped.has(village.id) || equipped.has(`${village.x}|${village.y}`) ? "true" : "false";
        return link;
    }

    function addStyles() {
        const style = document.createElement("style");
        style.textContent = `
            #reliquienstandort-panel {
                position: fixed;
                z-index: 1001;
                left: 8px;
                top: 96px;
                width: max-content;
                min-width: 210px;
                max-width: 340px;
                box-sizing: border-box;
                padding: 8px;
                border: 1px solid #a78c61;
                border-radius: 8px;
                background: #f1e3c3;
                color: #382919;
                box-shadow: 0 2px 6px #0003;
                font: 11px Verdana, sans-serif;
            }
            #reliquienstandort-panel h3 {
                margin: 0 0 7px;
                font-size: 12px;
            }
            #reliquienstandort-panel .rs-options {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                height: 30px;
                margin-bottom: 7px;
                white-space: nowrap;
            }
            #reliquienstandort-panel .rs-row {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 6px;
                min-width: 0;
                margin: 0;
            }
            #reliquienstandort-panel .rs-range-row {
                flex: 0 0 auto;
                height: 30px;
            }
            #reliquienstandort-panel .rs-ignore-row {
                flex: 0 0 auto;
                height: 30px;
                font-size: 10px;
                line-height: 1.15;
                white-space: nowrap;
            }
            #reliquienstandort-panel .rs-ignore-row span {
                min-width: 0;
            }
            #reliquienstandort-range {
                width: 62px;
                height: 28px;
                border: 1px solid #c5b28e;
                border-radius: 5px;
                background: #fffdf8;
                color: #302316;
                font: 11px Verdana, sans-serif;
            }
            #reliquienstandort-ignore {
                width: 15px;
                height: 15px;
                accent-color: #775431;
            }
            #reliquienstandort-button {
                width: 100%;
                min-height: 30px;
                border: 1px solid #80613d;
                border-radius: 5px;
                background: #775431;
                color: #fffaf0;
                font: bold 11px Verdana, sans-serif;
                cursor: pointer;
            }
            #reliquienstandort-button:disabled {
                cursor: wait;
                opacity: 0.65;
            }
            #reliquienstandort-result {
                height: 270px;
                margin-top: 7px;
                overflow-y: auto;
                overflow-x: hidden;
                line-height: 1.35;
                scrollbar-width: thin;
                scrollbar-color: #80613d #f1e3c3;
            }
            #reliquienstandort-result .rs-group {
                margin-top: 7px;
                white-space: nowrap;
            }
            #reliquienstandort-result .rs-group:first-child {
                margin-top: 0;
            }
            #reliquienstandort-result .rs-heading {
                display: block;
                margin-bottom: 2px;
                color: #382919;
                font-size: 11px;
            }
            #reliquienstandort-result ul {
                margin: 0;
                padding-left: 16px;
                white-space: nowrap;
            }
            #reliquienstandort-result li + li {
                margin-top: 2px;
            }
            #reliquienstandort-result li.rs-equipped {
                margin-left: -4px;
                padding: 2px 4px;
                border-radius: 4px;
                background: #b8d89a;
                box-shadow: inset 3px 0 #5f862f;
                color: #263318;
            }
            #reliquienstandort-result a {
                color: #604526;
                white-space: nowrap;
            }
        `;
        document.head.appendChild(style);
    }

    function initPanel() {
        if (document.getElementById("reliquienstandort-panel")) return;

        addStyles();

        const panel = document.createElement("aside");
        panel.id = "reliquienstandort-panel";
        panel.innerHTML = `
            <h3>Reliquien-Standort</h3>
            <div class="rs-options">
                <div class="rs-row rs-range-row">
                    <label for="reliquienstandort-range">Bereich</label>
                    <select id="reliquienstandort-range" aria-label="Bereich">
                        <option value="2">2</option>
                        <option value="3">3</option>
                        <option value="4">4</option>
                    </select>
                </div>
                <label class="rs-row rs-ignore-row">
                    <span>Mit Reliquie ignorieren?</span>
                    <input id="reliquienstandort-ignore" type="checkbox">
                </label>
            </div>
            <button id="reliquienstandort-button" type="button">Bestimmen</button>
            <div id="reliquienstandort-result" aria-live="polite"></div>
        `;
        document.body.appendChild(panel);

        const rangeSelect = panel.querySelector("#reliquienstandort-range");
        const ignoreCheckbox = panel.querySelector("#reliquienstandort-ignore");
        const button = panel.querySelector("#reliquienstandort-button");
        const result = panel.querySelector("#reliquienstandort-result");

        const savedRange = localStorage.getItem(STORAGE_KEY_RANGE);
        if (["2", "3", "4"].includes(savedRange)) rangeSelect.value = savedRange;
        ignoreCheckbox.checked = localStorage.getItem(STORAGE_KEY_IGNORE) === "true";

        rangeSelect.addEventListener("change", () => localStorage.setItem(STORAGE_KEY_RANGE, rangeSelect.value));
        ignoreCheckbox.addEventListener("change", () => localStorage.setItem(STORAGE_KEY_IGNORE, String(ignoreCheckbox.checked)));

        button.addEventListener("click", async () => {
            const range = Number(rangeSelect.value);
            button.disabled = true;
            result.textContent = "Dörfer werden geprüft…";

            try {
                const villages = await loadOwnVillages();
                if (!villages.length) throw new Error("Keine eigenen Dörfer gefunden.");

                const equipped = await loadEquippedVillageIds();

                let candidates = villages;
                if (ignoreCheckbox.checked) {
                    candidates = villages.filter(village =>
                        !equipped.has(village.id) && !equipped.has(`${village.x}|${village.y}`)
                    );
                    if (!candidates.length) throw new Error("Kein Dorf ohne ausgerüstete Reliquie gefunden.");
                }

                const sortedCandidates = candidates
                    .map(village => ({ village, count: countInRange(village, villages, range) }))
                    .sort((a, b) => b.count - a.count
                        || a.village.y - b.village.y
                        || a.village.x - b.village.x
                        || a.village.name.localeCompare(b.village.name, "de"));

                const finalThresholdIndex = Math.min(14, sortedCandidates.length - 1);
                const finalThresholdCount = sortedCandidates[finalThresholdIndex]?.count;
                const rankedVillages = sortedCandidates.filter(entry => entry.count >= finalThresholdCount);

                result.replaceChildren();

                let currentCount = null;
                let group = null;
                let list = null;

                for (const entry of rankedVillages) {
                    if (entry.count !== currentCount) {
                        currentCount = entry.count;
                        group = document.createElement("section");
                        group.className = "rs-group";

                        const heading = document.createElement("strong");
                        heading.className = "rs-heading";
                        heading.textContent = `${entry.count} erreichte andere Dörfer`;
                        group.appendChild(heading);

                        list = document.createElement("ul");
                        group.appendChild(list);
                        result.appendChild(group);
                    }

                    const item = document.createElement("li");
                    if (equipped.has(entry.village.id) || equipped.has(`${entry.village.x}|${entry.village.y}`)) {
                        item.className = "rs-equipped";
                    }
                    item.appendChild(createVillageLink(entry.village, equipped));
                    list.appendChild(item);
                }

                if (typeof UI?.success === "function") {
                    const bestCount = rankedVillages.filter(entry => entry.count === rankedVillages[0].count).length;
                    UI.success(`Bereich ${range}: ${bestCount} bester Standort${bestCount === 1 ? "" : "e"}.`);
                }
            } catch (error) {
                result.textContent = "Fehler: " + error.message;
                console.error("UI: Reliquien Standort", error);
                if (typeof UI?.error === "function") UI.error(error.message);
            } finally {
                button.disabled = false;
            }
        });
    }

    initPanel();
})();
