// ==UserScript==
// @name         Karte: BB in Range Finder
// @namespace    http://tampermonkey.net/
// @version      1.0.1
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Karte_%20BB%20in%20Range%20Finder.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Karte_%20BB%20in%20Range%20Finder.user.js
// @description  Findet Barbarendörfer unter Angabe von inner und outer Radius zu irgendeinem eigenen Dorf und prüft, ob diese schon im FA sind
// @author       Strichmaennchen
// @match        https://*.die-staemme.de/game.php?*screen=map*
// ==/UserScript==

(function () {
    'use strict';

    // Debug
    const DEBUG = true;
    const log = (...a) => DEBUG && console.log("[DEBUG]", ...a);

    // Hilfsfunktionen
    async function getParams() {
        return new Promise(resolve => {
            const old = document.getElementById("twRadiusDialog");
            if (old) old.remove();

            const overlay = document.createElement("div");
            overlay.id = "twRadiusDialog";
            overlay.style.cssText = `
            position: fixed;
            inset: 0;
            background: rgba(0,0,0,0.55);
            z-index: 999999;
            display: flex;
            align-items: center;
            justify-content: center;
        `;

            const box = document.createElement("div");
            box.style.cssText = `
            background: #f4e4bc;
            border: 3px solid #8b5a2b;
            border-radius: 8px;
            padding: 20px 25px;
            width: 360px;
            font-family: Verdana, sans-serif;
            color: #3c2f1e;
        `;

            box.innerHTML = `
            <h2 style="margin-top:0; text-align:center;">Radius einstellen</h2>

            <label><b>Innerer Radius:</b></label><br>
            <input id="twInner" type="number" value="0" min="0"
                   style="width:100%; padding:4px; margin-bottom:12px;"><br>

            <label><b>Äußerer Radius:</b></label><br>
            <input id="twOuter" type="number" value="20" min="1"
                   style="width:100%; padding:4px; margin-bottom:12px;"><br>

            <label><b>Punktegrenze(n):</b></label><br>
            <select id="twMode" style="width:100%; padding:4px; margin-bottom:15px;">
                <option value="over">Über Punkte</option>
                <option value="under">Unter Punkte</option>
                <option value="between">Zwischen Punkten</option>
                <option value="outside">Außerhalb Punkten</option>
            </select>

            <label><b>Punkte 1:</b></label><br>
            <input id="twPoints1" type="number" value="0" min="0"
                   style="width:100%; padding:4px; margin-bottom:12px;"><br>

            <div id="twRangeBlock" style="display:none;">
                <label><b>Punkte 2:</b></label><br>
                <input id="twPoints2" type="number" value="12000" min="0"
                       style="width:100%; padding:4px; margin-bottom:12px;"><br>
            </div>

            <label style="display:flex; align-items:center; gap:6px; margin-top:10px;">
                <input type="checkbox" id="twOnlyNew">
                Nur neue BBs? (Nicht im FA)
            </label>

            <div style="text-align:center; margin-top:20px;">
                <button id="twStartBtn" class="btn" style="padding:6px 12px; margin-right:10px;">Start</button>
                <button id="twCancelBtn" class="btn" style="padding:6px 12px;">Abbrechen</button>
            </div>
        `;

            overlay.appendChild(box);
            document.body.appendChild(overlay);

            // Sichtbarkeit Punkte 2
            const modeSelect = document.getElementById("twMode");
            const rangeBlock = document.getElementById("twRangeBlock");

            function updateVisibility() {
                const mode = modeSelect.value;
                if (mode === "between" || mode === "outside") {
                    rangeBlock.style.display = "block";
                } else {
                    rangeBlock.style.display = "none";
                }
            }

            modeSelect.addEventListener("change", updateVisibility);
            updateVisibility();

            // Cancel
            document.getElementById("twCancelBtn").onclick = () => {
                overlay.remove();
                resolve(null);
            };

            // Start
            document.getElementById("twStartBtn").onclick = () => {
                const inner = Number(document.getElementById("twInner").value);
                const outer = Number(document.getElementById("twOuter").value);

                const mode = document.getElementById("twMode").value;
                const points1 = Number(document.getElementById("twPoints1").value);
                const points2 = mode === "between" || mode === "outside"
                ? Number(document.getElementById("twPoints2").value)
                : null;

                const onlyNew = document.getElementById("twOnlyNew").checked;

                if (isNaN(inner) || isNaN(outer) || outer <= inner) {
                    UI.ErrorMessage("Ungültige Radiuswerte");
                    return;
                }

                overlay.remove();
                resolve({ inner, outer, mode, points1, points2, onlyNew });
            };
        });
    }

    function calculateDistance(coordA, coordB) {
        const [x1, y1] = coordA.split("|").map(Number);
        const [x2, y2] = coordB.split("|").map(Number);
        return Math.hypot(x1 - x2, y1 - y2);
    }
    function getBarbs(params) {
        return new Promise(resolve => {
            $.get("map/village.txt", data => {
                const lines = data.trim().split("\n");

                const myID = game_data.player.id;
                const ownVillages = [];
                const barbarianVillages = [];
                const result = [];

                const { inner, outer, mode, points1, points2, onlyNew } = params;

                // Dörfer einlesen
                for (const line of lines) {
                    const parts = line.split(",");

                    const owner = Number(parts[4]);
                    const points = Number(parts[5]);   // Punkte stehen IMMER an Index 5
                    const coord = `${parts[2]}|${parts[3]}`;

                    if (owner === myID) {
                        ownVillages.push(coord);
                    } else if (owner === 0) {
                        barbarianVillages.push({ coord, points });
                    }
                }

                // Hilfsfunktion: Punktefilter
                function passesPointFilter(p) {
                    switch (mode) {
                        case "over": return p > points1;
                        case "under": return p < points1;
                        case "between": return p >= points1 && p <= points2;
                        case "outside": return p < points1 || p > points2;
                    }
                    return true;
                }

                // Nach Entfernung + Punkte filtern
                for (const barb of barbarianVillages) {

                    // Punktefilter
                    if (!passesPointFilter(barb.points)) {
                        log(`${barb.coord}: Erfüllt Punktefilter nicht, skip`);
                        continue;
                    }

                    // Entfernung prüfen
                    for (const own of ownVillages) {
                        const dist = calculateDistance(barb.coord, own);

                        if (dist >= inner && dist <= outer) {
                            result.push(barb.coord);
                            break;
                        }
                        else {
                            log(`${barb.coord}: Erfüllt Entfernungsfilter nicht, skip`);
                        }
                    }
                }

                resolve(result);
            });
        });
    }

    function getFAVillages() {
        return new Promise(resolve => {
            let coordinates = [];

            // 1. Erste Seite laden und Anzahl Seiten bestimmen
            $.get('game.php?&screen=am_farm').done(response => {
                const pages = $(response).find("#plunder_list_nav .paged-nav-item").length;

                const links = pages > 0
                ? [...Array(pages).keys()].map(i => `/game.php?screen=am_farm&order=distance&dir=asc&Farm_page=${i}`)
                : ["/game.php?screen=am_farm"];

                // 2. Seiten nacheinander laden
                let index = 0;

                function loadNext() {
                    if (index >= links.length) {
                        resolve(coordinates);
                        return;
                    }

                    $.get(links[index]).done(data => {
                        const found = $(data).find("#plunder_list")[0]
                        .innerHTML.match(/\d+\|\d+/g);

                        if (found) coordinates.push(...found);

                        index++;
                        loadNext(); // nächste Seite laden
                    });
                }

                loadNext();
            });
        });
    }
    function showCoordsOverlay(coords) {
        const overlay = document.createElement("div");
        overlay.style = `
        position: fixed;
        top: 120px;
        left: 50%;
        transform: translateX(-50%);
        width: 420px;
        background: #f4e4bc;
        border: 2px solid #804000;
        padding: 15px;
        z-index: 99999;
        font-size: 14px;
        max-height: 500px;
        overflow-y: auto;
    `;

        const title = document.createElement("h2");
        title.textContent = `Gefundene Barbarendörfer (${coords.length})`;
        title.style = `
        margin-top: 0;
        text-align: center;
        font-size: 18px;
        color: #5a2a00;
    `;
        overlay.appendChild(title);

        const textarea = document.createElement("textarea");
        textarea.style = `
        width: 100%;
        height: 250px;
        font-size: 13px;
        padding: 5px;
    `;
        textarea.value = coords.join(" ");
        overlay.appendChild(textarea);

        const copyBtn = document.createElement("button");
        copyBtn.textContent = "Kopieren";
        copyBtn.style = `
        margin-top: 10px;
        width: 100%;
        padding: 8px;
        background: #cfa;
        border: 1px solid #080;
        cursor: pointer;
        font-weight: bold;
    `;
        copyBtn.onclick = () => {
            textarea.select();
            document.execCommand("copy");
        };
        overlay.appendChild(copyBtn);

        const closeBtn = document.createElement("button");
        closeBtn.textContent = "Schließen";
        closeBtn.style = `
        margin-top: 10px;
        width: 100%;
        padding: 8px;
        background: #fbb;
        border: 1px solid #800;
        cursor: pointer;
        font-weight: bold;
    `;
        closeBtn.onclick = () => overlay.remove();
        overlay.appendChild(closeBtn);

        document.body.appendChild(overlay);
    }

    // Ladeanzeige
    function showLoadingOverlay() {
        // Falls schon vorhanden → löschen
        const old = document.getElementById("twLoadingOverlay");
        if (old) old.remove();

        const overlay = document.createElement("div");
        overlay.id = "twLoadingOverlay";
        overlay.style.cssText = `
        position: fixed;
        inset: 0;
        background: rgba(0,0,0,0.55);
        z-index: 999999;
        display: flex;
        align-items: center;
        justify-content: center;
    `;

        const box = document.createElement("div");
        box.style.cssText = `
        background: #f4e4bc;
        border: 3px solid #8b5a2b;
        border-radius: 8px;
        padding: 25px 35px;
        text-align: center;
        font-family: Verdana, sans-serif;
        color: #3c2f1e;
        box-shadow: 0 0 20px rgba(0,0,0,0.5);
        width: 300px;
    `;

        // Lade-Kreis (CSS Animation)
        const spinner = document.createElement("div");
        spinner.style.cssText = `
        border: 6px solid #e8d8b8;
        border-top: 6px solid #8b5a2b;
        border-radius: 50%;
        width: 50px;
        height: 50px;
        margin: 0 auto 15px auto;
        animation: twSpin 1s linear infinite;
    `;

        // Animation definieren
        const style = document.createElement("style");
        style.textContent = `
        @keyframes twSpin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
        }
    `;
        document.head.appendChild(style);

        const text = document.createElement("div");
        text.textContent = "Skript läuft… bitte warten";
        text.style.fontSize = "16px";
        text.style.fontWeight = "bold";

        box.appendChild(spinner);
        box.appendChild(text);
        overlay.appendChild(box);
        document.body.appendChild(overlay);
    }
    function hideLoadingOverlay() {
        const overlay = document.getElementById("twLoadingOverlay");
        if (overlay) overlay.remove();
    }

    // Hauptfunktion
    async function runBBinRangeFinder() {
        //
        const params = await getParams();
        if (!params) return;
        const { inner, outer, mode, points1, points2, onlyNew } = params;

        //
        showLoadingOverlay();

        //
        const barbsInRange = await getBarbs(params);
        log("barbsInRange erfolgreich ermittelt", barbsInRange)

        //
        let result = barbsInRange;

        if (onlyNew) {
            const faVillages = await getFAVillages();
            const faVillagesSet = new Set(faVillages);
            result = barbsInRange.filter(coord => !faVillagesSet.has(coord));
        }

        // Fehlende Koords ausgeben
        showCoordsOverlay(result);
        log(`Gefundene Barbarendörfer im Radius (mode: ${onlyNew ? "onlyNew" : "all"}):`, result);

        //
        hideLoadingOverlay();
        log("Fertig! BB in Range wurden ausgelesen.");
    }

    // Button einfügen
    function addAnker() {
        const header = document.querySelector("#content_value > h2");
        if (!header) {
            log("Konnte H2 Header nicht finden und daher den Skript Button nicht einfügen, return");
            return;
        }

        const link = document.createElement("a");
        link.id = "BB_in_Range_Finder";
        link.textContent = "BB in Range Finder";
        link.style.marginLeft = "1em";
        link.style.cursor = "pointer";
        link.onclick = runBBinRangeFinder; // oder deine Funktion

        // Ankr direkt hinter dem H2 einfügen
        header.insertAdjacentElement("afterend", link);
    }
    addAnker();

})();
