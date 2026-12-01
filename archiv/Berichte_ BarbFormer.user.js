// ==UserScript==
// @name         Berichte: BarbFormer
// @version      1.0.0
// @description  Ließt Berichte aus, checkt die Spy Daten und erstellt RAM und KATTA Incs im WB Format
// @author       Strichmaennchen
// @match        https://*.die-staemme.de/*screen=report*
// ==/UserScript==

// Am besten die entsprechenden Berichte vorfiltern, z.B. nur welche mit Verlusten o.Ä.
// Standard Auswahl für die Gruppe fällt auf Namen "Farm". Ansonsten die 1. Gruppe.

(function() {
    'use strict';

    //
    const DEBUG = true;
    const log = (...args) => DEBUG && console.log("[DEBUG]", ...args);

    // Benötigte Rammen um Wall von Stufe[index] auf 0 zu bringen (mit den Äxten)
    // Original: [0,2,4,7,10,14,19,24,30,38,46,55,65,77,91,106,124,144,166,191,220]
    // Wall 4 als niedrigste Annahme - als Puffer, wenn niedriger Wall während Laufzeit nochmal +1/+2 baut.
    const ramsRequired = [0,10,10,10,10,14,19,24,30,38,46,55,65,77,91,106,124,144,166,191,220];

    // Benötigte Kattas um ein Gebäude auf Stufe[index] um 1 Stufe zu zerstören (bei Wall 0)
    const kattasRequiredPerLevel = [0,2,2,2,3,3,3,3,3,4,4,4,5,5,6,6,6,7,8,8,9,10,10,11,12,13,15,16,17,19,20];
    // Benötigte Kattas um ein Gebäude auf Stufe[row+1] um [index+1] Stufen zu zerstören (bei Wall 0)
    const kattaMatrix = [
        [2],
        [2,6],
        [2,6,10],
        [3,7,11,15],
        [3,7,12,17,21],
        [3,8,13,18,23,28],
        [3,9,14,20,25,31,36],
        [3,9,15,21,27,33,39,45],
        [4,10,17,23,30,36,43,49,56],
        [4,11,18,25,32,40,47,54,61,68],
        [4,12,20,28,35,43,51,59,66,74,82],
        [5,13,22,30,38,47,55,64,72,81,89,98],
        [5,14,23,33,42,51,60,69,79,88,97,106,115],
        [6,16,26,36,46,56,66,76,86,96,106,116,126,136],
        [6,17,28,39,50,61,72,82,93,104,115,126,137,148,159],
        [6,18,30,42,54,66,78,90,102,114,126,137,149,161,173,185],
        [7,20,33,46,59,72,85,98,111,124,137,150,163,176,189,202,215],
        [8,22,36,50,64,78,92,107,121,135,149,163,177,192,206,220,234,248],
        [8,24,39,54,70,85,101,116,132,147,162,178,193,209,224,240,255,270,286],
        [9,26,43,59,76,93,110,127,143,160,177,194,211,227,244,261,278,295,312,328],
        [10,28,46,65,83,101,120,138,156,175,193,211,230,248,266,285,303,321,340,358,376],
        [10,30,50,70,90,110,130,150,170,190,210,230,250,270,290,310,330,350,370,390,410,430],
        [11,33,55,77,98,120,142,164,186,207,229,251,273,294,316,338,360,382,403,425,447,469,490],
        [12,36,60,84,107,131,155,178,202,226,250,273,297,321,345,368,392,416,440,463,487,511,534,558],
        [13,39,65,91,117,143,169,195,220,246,272,298,324,350,376,401,427,453,479,505,531,557,583,608,634],
        [15,43,71,99,127,156,184,212,240,268,297,325,353,381,409,438,466,494,522,550,579,607,635,663,691,720],
        [16,47,77,108,139,170,200,231,262,292,323,354,385,415,446,477,508,538,569,600,631,661,692,723,754,784,815],
        [17,51,84,118,151,185,218,252,285,319,352,386,419,453,486,520,553,587,620,654,687,721,754,788,821,855,888,922],
        [19,55,92,128,165,201,238,274,311,347,384,420,457,493,530,567,603,640,676,713,749,786,822,859,895,932,968,1005,1041],
        [20,60,100,140,180,219,259,299,339,379,418,458,498,538,578,617,657,697,737,777,816,856,896,936,976,1015,1055,1095,1135,1175]
    ];

    //
    let commandCounter = 0;

    // Hilfsfunktionen
    async function openParameterDialog() {
        // Gruppen auslesen
        const url = TribalWars.buildURL('GET', 'groups', { ajax: 'load_group_menu' });
        const response = await fetch(url, { credentials: "include" });
        const data = await response.json();
        const groups = data.result.filter(g => g.type !== "separator").map(g => ({ id: g.group_id, name: g.name }));

        return new Promise(resolve => {

            // --- DARK BACKDROP ---
            const backdrop = document.createElement("div");
            backdrop.style.cssText = `
            position: fixed;
            inset: 0;
            background: rgba(0,0,0,0.55);
            z-index: 999998;
        `;

            // --- MAIN OVERLAY BOX ---
            const box = document.createElement("div");
            box.id = "twParamOverlay";
            box.style.cssText = `
            position: fixed;
            top: 50%;
            left: 50%;
            transform: translate(-50%, -50%);
            z-index: 999999;
            background: #f4e4bc;
            border: 3px solid #8b5a2b;
            border-radius: 8px;
            padding: 20px;
            width: 500px;
            max-height: 80vh;
            overflow-y: auto;
            box-shadow: 0 0 20px rgba(0,0,0,0.5);
            font-family: Verdana, sans-serif;
            color: #3c2f1e;
        `;

            // --- TITLE ---
            const title = document.createElement("h2");
            title.textContent = "BarbFormer – Parameter";
            title.style.marginTop = "0";
            box.appendChild(title);

            // --- STYLES ---
            const rowStyle = `
            display: flex;
            justify-content: space-between;
            align-items: center;
            margin-bottom: 12px;
        `;

            const inputStyle = `
            padding: 4px;
            border: 1px solid #8b5a2b;
            width: 160px;
            background: #fff8e6;
        `;

            const btnStyle = `
            padding: 8px 14px;
            background: #8b5a2b;
            color: white;
            border: none;
            border-radius: 4px;
            cursor: pointer;
            font-weight: bold;
            margin-left: 6px;
        `;

            // --- GROUP OPTIONS ---
            const groupOptions = groups
            .map(g => `<option value="${g.id}" ${g.name === "Farm" ? "selected" : ""}>${g.name} (${g.id})</option>`)
            .join("");

            // --- CONTENT ---
            box.innerHTML += `
            <div style="${rowStyle}">
                <label title="Nur eigene Dörfer aus dieser Gruppe werden verarbeitet">Gruppe für eigene Dörfer:</label>
                <select id="pf_group" style="${inputStyle}">
                    ${groupOptions}
                </select>
            </div>

            <div style="${rowStyle}">
                <label title="Maximale Anzahl Felder, die ein BB Dorf entfernt sein darf">Max. Entfernung in Feldern:</label>
                <input id="pf_maxRange" type="number" style="${inputStyle}" value="24">
            </div>

            <div style="${rowStyle}">
                <label title="Verbleibende Anzahl RAM im Dorf">Ram‑Puffer stehen lassen:</label>
                <input id="pf_remainingRam" type="number" style="${inputStyle}" value="0">
            </div>

            <div style="${rowStyle}">
                <label title="Verbleibende Anzahl KATTA im Dorf">Katta‑Puffer stehen lassen:</label>
                <input id="pf_remainingKatta" type="number" style="${inputStyle}" value="0">
            </div>

            <div style="${rowStyle}">
                <label title="Der 1. Befehl im Plan muss erst nach dem Puffer abgeschickt werden">Puffer 1. Befehl in Minuten:</label>
                <input id="pf_sendPuffer" type="number" style="${inputStyle}" value="10">
            </div>

            <div style="${rowStyle}">
                <label title="Wenn nicht gewählt, wird priorisiert HG/Kaserne gekattert, aber auch Schmiede, Werkstatt, Stall, Markt, BH">Nur HG/Kaserne kattern?:</label>
                <input id="pf_onlyHGKasi" type="checkbox" style="${inputStyle}" checked>
            </div>

            <div style="${rowStyle}">
                <label title="Wenn gewählt, wird nur 1 Angriff pro Gebäude erstellt, statt Katta Ketten (Benötigt deutlich mehr Kattas)">Lazy Kattern?</label>
                <input id="pf_lazyKattern" type="checkbox" style="${inputStyle}">
            </div>

            <div style="text-align:right; margin-top:15px;">
                <button id="pf_start" style="${btnStyle}">Start</button>
                <button id="pf_cancel" style="${btnStyle}">Abbrechen</button>
            </div>
        `;

            // --- APPEND ---
            document.body.appendChild(backdrop);
            document.body.appendChild(box);

            // --- BUTTON LOGIC ---
            box.querySelector("#pf_start").onclick = () => {
                const params = {
                    group: box.querySelector("#pf_group").value,
                    maxRange: Number(box.querySelector("#pf_maxRange").value),
                    remainingRam: Number(box.querySelector("#pf_remainingRam").value),
                    remainingKatta: Number(box.querySelector("#pf_remainingKatta").value),
                    sendPuffer: Number(box.querySelector("#pf_sendPuffer").value),
                    onlyHGKasi: box.querySelector("#pf_onlyHGKasi").checked,
                    lazyKattern: box.querySelector("#pf_lazyKattern").checked,
                };

                backdrop.remove();
                box.remove();
                resolve(params);
            };

            box.querySelector("#pf_cancel").onclick = () => {
                backdrop.remove();
                box.remove();
                resolve(null);
            };
        });
    }
    async function readReports() {
        //
        const pageLinks = [...document.querySelectorAll("a.paged-nav-item")];
        const lastUrl = pageLinks?.at(-1)?.href;
        const match = lastUrl?.match(/from=(\d+)/);
        const max = match ? Number(match[1]) : 0;
        //console.log("check", "max", max);

        //
        const steps = Number(document.querySelector('input[name="page_size"]')?.value) || 0;
        //console.log("check", "steps", steps);

        //
        const targetVillages = {};
        const toClean = {};

        for (let page = 0; page <= max; page += steps) {
            //
            const url = TribalWars.buildURL("GET", "report", { mode: "all", from: page });
            const html = await fetch(url, { credentials: "include" }).then(r => r.text());
            const doc = new DOMParser().parseFromString(html, "text/html");

            //
            const rows = [...doc.querySelectorAll("#report_list tr[class*='report-']")];

            for (const row of rows) {
                // Report-ID extrahieren
                const id = [...row.classList].find(c => c.startsWith("report-"))?.replace("report-", "");
                if (!id) continue;

                // Bericht laden
                const reportUrl = TribalWars.buildURL("GET", "report", { view: id });
                const html = await fetch(reportUrl, { credentials: "include" }).then(r => r.text());
                const doc = new DOMParser().parseFromString(html, "text/html");

                // Anchor Link auslesen
                const anchor = doc.querySelector("#attack_info_def .village_anchor");

                // Dorf-ID bestimmen
                const villageId = anchor?.getAttribute("data-id");
                if (!villageId) {
                    log(`Bericht ${id}: Konnte villageId nicht extrahieren, skip`);
                    continue;
                }

                // Prüfen, ob es ein BB Dorf ist
                const isBB = anchor?.getAttribute("data-player") === "0";
                if (!isBB) {
                    log(`Bericht ${id}: Dorf ${villageId} ist kein BB Dorf, skip`);
                    continue;
                }

                // Prüfen, ob Dorf schon beachtet wurde (aktueller Bericht liegt vor und wurde gelesen)
                if (targetVillages[villageId]) {
                    log(`Bericht ${id}: Dorf ${villageId} wurde bereits verarbeitet, skip`);
                    continue;
                }

                // Coords bestimmen
                const coords = anchor?.textContent.trim().match(/\d+\|\d+/)?.[0];
                if (!coords) {
                    log(`Bericht ${id}: Für Dorf ${villageId} konnten keine Koordinaten extrahiert werden, skip`);
                    continue;
                }

                // Prüfen, ob Dorf clean ist
                const isClean = [...doc.querySelectorAll("#attack_info_def_units tr:nth-child(2) .unit-item")]?.every(cell => Number(cell.getAttribute("data-unit-count")) === 0);
                if (!isClean) {
                    log(`Bericht ${id}: Dorf ${villageId} ist nicht clean, hinzufügen zu toClean, skip`);
                    toClean[villageId] = { coords };
                    continue;
                }

                // Gebäude-Spähdaten extrahieren
                const spyBuilding = doc.querySelector("#attack_spy_building_data");
                if (!spyBuilding) {
                    log(`Bericht ${id}: Für Dorf ${villageId} konnten keine Gebäudedaten gelesen werden (keine Spys), daher nur default Wall 5 Bash`);
                    targetVillages[villageId] = { coords };
                    continue;
                }

                let buildingData;
                try {
                    buildingData = JSON.parse(spyBuilding.getAttribute("value")?.replace(/^value='/, "").replace(/'$/, ""));
                }
                catch (e) {
                    log(`Bericht ${id}: Fehler beim Parsen der Gebäudedaten für Dorf ${villageId}, skip`, e);
                    continue;
                }

                // Nur relevante Gebäude extrahieren
                const wanted = ["main", "barracks", "smith", "stable", "garage", "market", "farm", "storage", "wall"];

                const buildings = {};
                for (const building of buildingData) {
                    if (wanted.includes(building.id)) {
                        buildings[building.id] = Number(building.level);
                    }
                }

                // Fehlende Gebäude auf 0 setzen
                wanted.forEach(key => {
                    if (!(key in buildings)) buildings[key] = 0;
                });

                // In Ergebnis speichern
                targetVillages[villageId] = {
                    coords,
                    buildings
                };

                log(`Bericht ${id}: Gebäude für Dorf ${villageId}`, buildings);
            }
        }

        log("Berichte ausgelesen:", targetVillages);
        return { targetVillages, toClean };
    }
    async function readGroupVillages(params) {
        const url = TribalWars.buildURL('GET', 'overview_villages', { mode: 'combined', group: params.group });
        const html = await fetch(url, { credentials: 'include' }).then(r => r.text());
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const rows = doc.querySelectorAll('#combined_table .row_a, #combined_table .row_b');

        const result = {};

        rows.forEach(row => {
            // Dorf-ID
            const id = row.querySelector('.quickedit-vn')?.getAttribute('data-id');
            if (!id) return;

            // Koords
            const coords = row.querySelector(".quickedit-label")?.textContent.trim().match(/\d+\|\d+/)?.[0];

            // Einheiten
            const units = {};
            [...row.querySelectorAll('.unit-item')].forEach((cell, index) => {
                const unitType = game_data.units[index];
                if (!unitType || !['axe', 'spy', 'ram', 'catapult'].includes(unitType)) return;

                units[unitType] = Number(cell.textContent.trim()) || 0;
            });

            // Im Ergebnis speichern
            result[id] = {
                coords,
                units
            };;

            log(`Dorf ${id}: Truppen`, units);
        });

        log('Truppen aus Gruppe geladen:', result);
        return result;
    }
    function calculateDistance(coordA, coordB) {
        const [x1, y1] = coordA.split("|").map(Number);
        const [x2, y2] = coordB.split("|").map(Number);
        return Math.hypot(x1 - x2, y1 - y2);
    }
    function findNearestVillageRam(ownVillages, params, neededRams, neededAxe, targetCoords) {
        let best = null;
        let bestDist = Infinity;

        for (const ownId in ownVillages) {
            // Schnellerer Zugriff
            const { coords, units } = ownVillages[ownId];

            // Check benötigte Rammen, Äxte und 1 Spy
            if (units.ram < params.remainingRam + neededRams) continue;
            if (units.axe < neededAxe) continue;
            if (units.spy < 1) continue;

            // Check Distanz
            const distance = calculateDistance(coords, targetCoords);
            if (distance > params.maxRange) continue;

            // Check, ob aktuelles Dorf besser als vorherige Dörfer
            if (distance < bestDist) {
                bestDist = distance;
                best = { ownId, distance };
            }
        }

        return best;
    }
    function findNearestVillageKatta(ownVillages, params, neededKattas, targetCoords) {
        let best = null;
        let bestDist = Infinity;

        for (const ownId in ownVillages) {
            // Schnellerer Zugriff
            const { coords, units } = ownVillages[ownId];

            // Check benötigte Kattas und 1 Spy
            const available = units.catapult - params.remainingKatta;
            if (available < neededKattas) continue;
            if (units.spy < 1) continue;

            // Check Distanz
            const distance = calculateDistance(coords, targetCoords);
            if (distance > params.maxRange) continue;

            // Check, ob aktuelles Dorf besser als vorherige Dörfer
            if (distance < bestDist) {
                bestDist = distance;
                best = { ownId, distance, available };
            }
        }

        return best;
    }
    function getWbCommand(params, ownId, targetId, unit, distance, type, axe, ram, katta) {
        // 30 Minuten pro Feld mir RAM / KATTA
        const travelMs = distance * 30 * 60 * 1000;
        const bufferMs = params.sendPuffer * 60 * 1000;
        const arrivalTime = new Date().getTime() + travelMs + bufferMs;

        return (
            ownId + "&" +
            targetId + "&" +
            unit + "&" + // Einheit. 'ram' || 'catapult'
            arrivalTime + "&" +
            type + "&" + // Typ (Icon). 45 = Wallbrecher, 30 = HG, 31 = Kaserne, usw.
            "false&false&" +
            "spear=/sword=/axe=" + btoa(axe) +
            "/archer=/spy=" + btoa(1) +
            "/light=/marcher=/heavy=" +
            "/ram=" + btoa(ram) +
            "/catapult=" + btoa(katta) +
            "/knight=/snob=/militia=MA=="
        );

    }
    function showCommandOverlay(targetVillages, toClean) {
        // Falls Overlay schon existiert → löschen
        const old = document.getElementById("twCommandOverlay");
        if (old) old.remove();

        // Overlay erstellen
        const overlay = document.createElement("div");
        overlay.id = "twCommandOverlay";
        overlay.style.position = "fixed";
        overlay.style.top = "50%";
        overlay.style.left = "50%";
        overlay.style.transform = "translate(-50%, -50%)";
        overlay.style.zIndex = "99999";
        overlay.style.background = "#f4e4bc";
        overlay.style.border = "3px solid #8b5a2b";
        overlay.style.borderRadius = "8px";
        overlay.style.padding = "20px";
        overlay.style.maxHeight = "80vh";
        overlay.style.overflowY = "auto";
        overlay.style.width = "650px";
        overlay.style.boxShadow = "0 0 20px rgba(0,0,0,0.5)";
        overlay.style.fontFamily = "Verdana, sans-serif";

        // Titel
        const title = document.createElement("h2");
        title.textContent = "Generierte Befehle";
        title.style.marginTop = "0";
        overlay.appendChild(title);

        // GLOBALER COPY BUTTON
        const globalCopyBtn = document.createElement("button");
        globalCopyBtn.textContent = "Alle Befehle kopieren";
        globalCopyBtn.style.padding = "8px 14px";
        globalCopyBtn.style.cursor = "pointer";
        globalCopyBtn.style.background = "#8b5a2b";
        globalCopyBtn.style.color = "white";
        globalCopyBtn.style.border = "none";
        globalCopyBtn.style.borderRadius = "4px";
        globalCopyBtn.style.marginBottom = "10px";

        globalCopyBtn.onclick = () => {
            let all = [];

            for (const targetId in targetVillages) {
                all.push(...targetVillages[targetId].commands);
            }

            navigator.clipboard.writeText(all.join("\n"));
            globalCopyBtn.textContent = "Alle kopiert!";
            setTimeout(() => globalCopyBtn.textContent = "Alle Befehle kopieren", 1500);
        };

        overlay.appendChild(globalCopyBtn);

        // TOCLEAN BUTTON
        const toCleanBtn = document.createElement("button");
        toCleanBtn.textContent = "BBs cleanen";
        toCleanBtn.style.padding = "8px 14px";
        toCleanBtn.style.cursor = "pointer";
        toCleanBtn.style.background = "#8b5a2b";
        toCleanBtn.style.color = "white";
        toCleanBtn.style.border = "none";
        toCleanBtn.style.borderRadius = "4px";
        toCleanBtn.style.marginLeft = "10px";

        overlay.appendChild(toCleanBtn);

        // Container für die Linkliste
        const cleanContainer = document.createElement("div");
        cleanContainer.style.padding = "10px";
        cleanContainer.style.marginBottom = "10px";
        cleanContainer.style.border = "1px solid #c9a66b";
        cleanContainer.style.borderRadius = "6px";
        cleanContainer.style.background = "#fff8e6";
        cleanContainer.style.display = "none";

        overlay.appendChild(cleanContainer);

        // Click Handeler
        toCleanBtn.onclick = () => {
            cleanContainer.innerHTML = ""; // leeren

            const ids = Object.keys(toClean);
            if (ids.length === 0) {
                cleanContainer.textContent = "Keine Dörfer zu reinigen.";
                cleanContainer.style.display = "block";
                return;
            }

            const list = document.createElement("div");
            list.style.fontSize = "14px";
            list.style.lineHeight = "1.6";

            const links = ids.map(id => {
                const coords = toClean[id].coords;

                const a = document.createElement("a");
                a.href = `/game.php?screen=info_village&id=${id}`;
                a.textContent = coords;
                a.target = "_blank";
                a.rel = "noopener noreferrer";
                a.style.color = "#804000";
                a.style.textDecoration = "underline";

                return a.outerHTML;
            });

            list.innerHTML = links.join(", ");
            cleanContainer.appendChild(list);
            cleanContainer.style.display = "block";
        };

        // Close Button
        const closeBtn = document.createElement("button");
        closeBtn.textContent = "X";
        closeBtn.style.position = "absolute";
        closeBtn.style.top = "10px";
        closeBtn.style.right = "10px";
        closeBtn.style.cursor = "pointer";
        closeBtn.style.background = "#8b5a2b";
        closeBtn.style.color = "white";
        closeBtn.style.border = "none";
        closeBtn.style.padding = "4px 8px";
        closeBtn.style.borderRadius = "4px";
        closeBtn.onclick = () => overlay.remove();
        overlay.appendChild(closeBtn);

        // Inhalt pro targetVillage
        for (const targetId in targetVillages) {
            const village = targetVillages[targetId];
            const commands = village.commands;

            const block = document.createElement("div");
            block.style.marginBottom = "10px";
            block.style.padding = "10px";
            block.style.border = "1px solid #c9a66b";
            block.style.borderRadius = "6px";
            block.style.background = "#fff8e6";

            // Header erstellen
            const header = document.createElement("h3");
            const link = document.createElement("a");
            link.href = `/game.php?screen=info_village&id=${targetId}`;
            link.textContent = `Dorf ${targetId} (${village.coords})`;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            link.style.color = "#804000";
            link.style.textDecoration = "underline";
            header.appendChild(link);
            block.appendChild(header);

            const textarea = document.createElement("textarea");
            textarea.value = commands.join("\n");
            textarea.style.width = "100%";
            textarea.style.height = (commands.length * 20 + 40) + "px";
            textarea.style.maxHeight = "80px";
            textarea.style.overflowY = "auto";
            textarea.style.fontFamily = "monospace";
            textarea.style.marginBottom = "10px";
            block.appendChild(textarea);

            const copyBtn = document.createElement("button");
            copyBtn.textContent = "Nur dieses Dorf kopieren";
            copyBtn.style.padding = "6px 12px";
            copyBtn.style.cursor = "pointer";
            copyBtn.style.background = "#8b5a2b";
            copyBtn.style.color = "white";
            copyBtn.style.border = "none";
            copyBtn.style.borderRadius = "4px";

            copyBtn.onclick = () => {
                navigator.clipboard.writeText(textarea.value);
                copyBtn.textContent = "Kopiert!";
                setTimeout(() => copyBtn.textContent = "Nur dieses Dorf kopieren", 1500);
            };

            block.appendChild(copyBtn);
            overlay.appendChild(block);
        }

        document.body.appendChild(overlay);
    }
    function processBuildingArray(buildingArray, ownVillages, params, targetCoords, targetId, buildings, commands) {
        for (const building of buildingArray) {
            // Schnellerer Zugriff
            let level = building.level;
            const min = building.min;
            const typeCode = building.typeCode;

            // Check, ob schon min Level
            if (level <= min) continue;

            // Kattas berechnen, um komplett auf minLevel zu ziehen
            let totalNeeded = 0;

            if (params.lazyKattern) {
                totalNeeded = kattaMatrix[level - 1][level - min - 1];
            } else {
                for (let lvl = level; lvl > min; lvl--) totalNeeded += kattasRequiredPerLevel[lvl];
            }

            // FULL: Komplett auf min kattern
            const result = findNearestVillageKatta(ownVillages, params, totalNeeded, targetCoords); // { ownId, distance, available }
            if (result) {
                const { ownId, distance, available } = result;
                log(`${building.type} in targetVillage mit id ${targetId} wird vollständig gecleart durch eigenes Dorf mit id ${ownId}`);

                // Lazy Kattern: Einzelner Befehl
                if (params.lazyKattern) {
                    // Command erzeugen, pushen und Counter erhöhen
                    const command = getWbCommand(params, ownId, targetId, "catapult", distance, typeCode, 0, 0, totalNeeded);
                    commands.push(command);
                    commandCounter++;
                }
                // Normales Kattern: Level für Level zerstören
                else {
                    for (let lvl = level; lvl > min; lvl--) {
                        const need = kattasRequiredPerLevel[lvl];

                        // Command erzeugen, pushen und Counter erhöhen
                        const command = getWbCommand(params, ownId, targetId, "catapult", distance, typeCode, 0, 0, need);
                        commands.push(command);
                        commandCounter++;
                    }
                }

                // Kattas und 1 Spy abziehen
                ownVillages[ownId].units.catapult -= totalNeeded;
                ownVillages[ownId].units.spy -= 1;

                // Gebäudelevel reduzieren
                buildings[building.type] = min;
                building.level = min;

                // Innere for-Schleife verlassen, weil wir komplett auf min gezogen haben
                continue;
            }

            // PARTIAL: Check ob zumindest 1 Stufe zerstört werden kann und wenn ja, maximale Anzahl Stufen zerstören
            const partialNeeded = kattasRequiredPerLevel[level];
            const resultPartial = findNearestVillageKatta(ownVillages, params, partialNeeded, targetCoords); // { ownId, distance, available }
            if (!resultPartial) {
                log(`Kein eigenes Dorf in Reichweite mit genügend Kattas für ${building.type} in targetVillage mit id ${targetId} gefunden`);
                continue;
            }

            const { ownId, distance, available } = resultPartial;
            let remainingKattas = available;
            let currentLevel = level;

            // Lazy Kattern: Einzelner Befehl, der maximale Anzahl Stufen zerstört
            if (params.lazyKattern) {
                // Entsprechende Abstufung holen
                const row = kattaMatrix[level - 1];

                // Von hinten nach vorne prüfen, welche maximale Stufe zerstört werden kann
                let need = 0;
                for (let lvl = level; lvl > min; lvl--) {
                    const n = row[lvl - min - 1];
                    if (available >= n) {
                        need = n;
                        remainingKattas -= need;
                        currentLevel = lvl - 1;
                        break;
                    }
                }

                // Command erzeugen, pushen und Counter erhöhen
                const command = getWbCommand(params, ownId, targetId, "catapult", distance, typeCode, 0, 0, need);
                commands.push(command);
                commandCounter++;
            }
            // Normales Kattern: Level für Level zerstören, solange Kattas reichen
            else {
                for (let lvl = currentLevel; lvl > min; lvl--) {
                    const need = kattasRequiredPerLevel[lvl];
                    if (need > remainingKattas) break;

                    // Command erzeugen, pushen und Counter erhöhen
                    const command = getWbCommand(params, ownId, targetId, "catapult", distance, typeCode, 0, 0, need);
                    commands.push(command);
                    commandCounter++;

                    remainingKattas -= need;
                    currentLevel = lvl - 1;
                }
            }

            //
            log(`${building.type} in targetVillage mit id ${targetId} wird von ${level} auf ${currentLevel} reduziert durch eigenes Dorf mit id ${ownId}`);

            // Kattas und Spy abziehen
            ownVillages[ownId].units.catapult -= (available - remainingKattas);
            ownVillages[ownId].units.spy -= 1;

            // Gebäudelevel reduzieren
            buildings[building.type] = currentLevel;
            level = currentLevel;
        }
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
    async function runBarbformer() {
        console.clear();
        log("Starte Barbformer...");

        // Parameter abfragen
        const params = await openParameterDialog();
        if (!params) {
            console.log("Keine Parameter erkannt, return");
            return;
        }
        log("Verwendete Parameter:", params);

        //
        showLoadingOverlay();

        //
        const { targetVillages, toClean } = await readReports();
        const ownVillages = await readGroupVillages(params);

        // targetVillages nach Distanz sortieren
        const sortable = Object.entries(targetVillages).map(([targetId, target]) => {
            let minDist = Infinity;

            for (const ownId in ownVillages) {
                const dist = calculateDistance(target.coords, ownVillages[ownId].coords);
                if (dist < minDist) minDist = dist;
            }

            return { targetId, target, minDist };
        });
        sortable.sort((a, b) => a.minDist - b.minDist);

        for (const key in targetVillages) delete targetVillages[key];
        for (const entry of sortable) targetVillages[entry.targetId] = entry.target;

        //
        const priorityBuildingsBase = [
            { type: "main", min: 1, typeCode: 30 },
            { type: "barracks", min: 0, typeCode: 31 }
        ];
        const secondaryBuildingsBase = [
            { type: "smith", min: 0, typeCode: 36 },
            { type: "stable", min: 0, typeCode: 32 },
            { type: "garage", min: 0, typeCode: 33 },
            { type: "market", min: 0, typeCode: 39 },
            { type: "farm", min: 10, typeCode: 43 },
            { type: "storage", min: 19, typeCode: 44 },
        ];

        //
        for (const targetId in targetVillages) {
            // Array für Befehle erstellen
            targetVillages[targetId].commands = [];

            // Schnellerer Zugriff
            const targetCoords = targetVillages[targetId].coords;
            const buildings = targetVillages[targetId]?.buildings;
            const commands = targetVillages[targetId].commands;

            // Wall zerstören
            const wall = buildings?.wall;
            if (wall > 0 || wall === undefined) {
                // Benötigte Ram und Axe berechnen
                const neededRams = wall ? ramsRequired[wall] : 10;
                const neededAxe = neededRams * 8;

                // Angreifer Dorf abfragen
                const result = findNearestVillageRam(ownVillages, params, neededRams, neededAxe, targetCoords);

                // Entfernen, wenn Wall nicht auf 0 gezogen werden kann
                if (!result) {
                    log(`Kein eigenes Dorf in Reichweite mit genügend Rammen für targetVillage mit id ${targetId} gefunden, skip`);
                    delete targetVillages[targetId];
                    continue;
                }

                const { ownId, distance } = result;
                log(`Wall in targetVillage mit id ${targetId} wird gecleart durch eigenes Dorf mit id ${ownId}`);

                // Command erzeugen, pushen und Counter erhöhen
                const command = getWbCommand(params, ownId, targetId, 'ram', distance, 45, neededAxe, neededRams, 0)
                commands.push(command);
                commandCounter++;

                // Benutzte Truppen abziehen
                ownVillages[ownId].units.ram -= neededRams;
                ownVillages[ownId].units.axe -= neededAxe;
                ownVillages[ownId].units.spy -= 1;
            }

            // Gebäude zerstören
            if (buildings !== undefined) {
                // Prio Gebäude zerstören
                const priorityBuildings = priorityBuildingsBase.map(b => ({ ...b, level: buildings[b.type] })).sort((a, b) => a.level - b.level);
                processBuildingArray(priorityBuildings, ownVillages, params, targetCoords, targetId, buildings, commands);

                // Andere Gebäude zerstören
                if (!params.onlyHGKasi) {
                    const secondaryBuildings = secondaryBuildingsBase.map(b => ({ ...b, level: buildings[b.type] }));
                    processBuildingArray(secondaryBuildings, ownVillages, params, targetCoords, targetId, buildings, commands);
                }
            }

            // Befehle alignen, sodass Wall zuerst zerstört wird
            if (commands.length === 0) {
                log(`Für targetVillage mit id ${targetId} konnten keine Befehle generiert werden, skip`);
                delete targetVillages[targetId];
                continue;
            }

            // Commands parsen
            const parsed = commands.map(cmd => {
                const parts = cmd.split("&");
                return {
                    parts,
                    unit: parts[2],
                    arrival: Number(parts[3])
                };
            });

            // Wenn erster Befehl kein RAM ist (Wall 0) oder buildings undefined (keine Kattas), dann nichts zu korrigieren
            const first = parsed[0];
            if (first.unit !== "ram" || buildings === undefined) continue;

            // Sonst mind. +1 Sekunde für alle anderen Befehle, die früher ankommen würden
            const nextAllowed = first.arrival + 1000;
            for (let i = 1; i < parsed.length; i++) {
                if (parsed[i].arrival < nextAllowed) {
                    parsed[i].arrival = nextAllowed;
                    parsed[i].parts[3] = String(nextAllowed);
                }
            }

            // Strings wieder zusammensetzen
            targetVillages[targetId].commands = parsed.map(p => p.parts.join("&"));
        }

        // Little bit Debug
        log("targetVillages", targetVillages);
        log("ownVillages", ownVillages);
        log("toClean", toClean);
        log("commandCounter", commandCounter);

        //
        hideLoadingOverlay();
        log("Fertig! Befehle wurden erstellt.");

        // Commands ausgeben
        showCommandOverlay(targetVillages, toClean);
    }

    // Button einfügen
    function addButton() {
        const modeMenu = document.querySelector("table.vis.modemenu");
        if (!modeMenu) {
            log("Konnte modeMenu nicht finden und daher den Skript Button nicht einfügen, return");
            return;
        }

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn"; // TW-Style
        btn.textContent = "BarbFormer";
        btn.style.marginTop = "6px";
        btn.style.width = "100px";
        btn.onclick = runBarbformer;

        // Button direkt nach dem modeMenu einfügen
        modeMenu.insertAdjacentElement("afterend", btn);
    }
    addButton();
})();

