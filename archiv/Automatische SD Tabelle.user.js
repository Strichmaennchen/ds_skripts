// ==UserScript==
// @name         Automatische SD Tabelle
// @namespace    https://dein-skript.de/
// @version      1.0.0
// @description  Ließt die Koordinaten in der Tabelle aus und matcht defenses im Dorf bzw. unterwegs, um dynamisch zu ermitteln, wie viel SD noch gebraucht wird
// @author       Strichmaennchen
// @match        https://*.die-staemme.de/game.php?*&screen=forum&screenmode=view_thread*&action=edit_post*
// @match        https://*.die-staemme.de/game.php?*&screen=forum&screenmode=view_forum*&mode=new_thread*
// @match        https://*.die-staemme.de/game.php?*&screen=forum&screenmode=view_thread*&edit_post_id*
// ==/UserScript==

(async function() {
    'use strict';

    // ==========================
    // KONFIGURATION
    // ==========================
    const DEBUG_LEVEL = "info"; // mögliche Werte: "info", "warn", "error", false
    const UNIT_STRENGTH = { speer: 1, sword: 1, archer: 1, heavy: 4 }

    // ==========================
    // DEBUG HELFER
    // ==========================
    function log(severity = "info", ...args) {
        if (!DEBUG_LEVEL) return;
        const DEBUG_LEVELS = { info: 1, warn: 2, error: 3 };

        // Wenn severity niedriger ist als DEBUG_LEVEL, dann nicht loggen
        if (DEBUG_LEVELS[severity] < DEBUG_LEVELS[DEBUG_LEVEL]) return;

        const now = new Date();
        const timestamp = now.toLocaleDateString() + " " + now.toLocaleTimeString();

        const logger = severity === "error" ? console.error : severity === "warn" ? console.warn : console.log;
        logger(`[DEF-FINDER ${timestamp}]`, ...args);
    }

    // ==========================
    // MODE BESTIMMEBN
    // ==========================
    const url = location.href;
    const MODE = url.includes("action=edit_post") ? "edit_post_action" : url.includes("mode=new_thread") ? "new_thread" : url.includes("edit_post_id") ? "edit_post" : "unknown";
    if (MODE === "unknown") {
        log("error", "MODE wurde nicht erkannt. Skript wird abgebrochen");
        return;
    }
    console.log("MODE", MODE);

    // ==========================
    // 0. SD TABELLE EINFÜGEN
    // ==========================
    function getSDTemplate() {
        const SD_TEMPLATE = `[b]Automatische SD Tabelle[/b]\n\n[table]\n[**]Dorfkoordinaten[||]MassUT[||]Spieler[||]REQ[||]IV[||]OTW[||]NEED[||]Skript[||]Bemerkung[/**]\n[/table]`;

        return SD_TEMPLATE;
    }
    function getExplanationTemplate() {
        const EXPLANATION_TEMPLATE = `\n\n[spoiler=Anforderungen / Limitierungen]-> SD Tabelle muss im 1. Post des Threads sein
-> SD Tabelle muss die 1. Tabelle im Post sein
-> SD Tabelle muss in dem Format sein mit 9 Spalten
[/spoiler]
[spoiler=Erklärung des Skripts][b]Grundsätzlich[/b]:
-> Das Skript ließt automatisch die Verteidigung der definierten Dörfer aus und befüllt die Tabelle.
-> Es werden Speere, Schwerter, Bogenschützen und SKs erkannt. Die Stärke kann im Skript unter UNIT_STRENGTH angepasst werden. Die Verteidigung wird durch den Divisor 100 geteilt.
(Beispiel: 1000 Speere = 10; 1000 Schwerter = 10; 500 Speere und 500 Schwerter = 10)
-> Dörfer, die nicht zum Stamm gehören, und fehlende Berechtigungen von Dorfbesitzern werden erkannt und unter Skript notiert

[b]Bedienung: Tabelle erstellen[/b]:
1) Neuen Thread erstellen
2) "SD Tabelle einfügen" Button klicken
3) Senden

[b]Bedienung: Zeilen hinzufügen[/b]:
1) Post mit der SD Tabelle bearbeiten
2) "Koordinaten hinzufügen"-Button klicken
3) Koordinaten in das Textfeld einfügen. Diese werden automatisch aus dem Text extrahiert, sofern sie im Format "xxx|yyy" vorliegen.
4) Für jede Koordinate im Popup REQ ausfüllen und optional Bemerkung
5) Übernehmen klicken

[b]Bedienung: Tabelle aktualisieren[/b]:
1) Vorschau erstellen
2) "Calculate SD" (rechts oben) ausführen
3) Speichern[/spoiler]
[spoiler=Erklärung der Spalten]1) Dorfkoordinaten: Die Koordinaten des Dorfes, das SD erhält.
2) MassUT: Link zur Massen Unterstützung mit dem entsprechenden Dorf als Ziel.
3) Spieler: Besitzer des Dorfes, sofern im Stamm.
4) REQ: Request bzw. Anforderung. Wie viel SD angefordert wird.
5) IV: In Village bzw. im Dorf. Wie viel sich derzeit im Dorf befindet.
6) OTW: On the way bzw. unterwegs: Wie viel derzeit unterwegs ist (z.B. eingehende UT, RZ, etc.)
7) NEED: Needed bzw. Benötigt. Bildet die Differenz aus REQ, IV und OTW. Wie viel aktuell noch geschickt werden muss.
8) Skript: Hilfsspalte für Anmerkungen des Skripts.
9) Bemerkung: Feld für eigene Kommentare. Dieses Feld bleibt beim Aktualisieren unverändert.[/spoiler]`;

        return EXPLANATION_TEMPLATE;
    }

    function addSDTableButton() {
        const tryAdd = () => {
            log("info", 'Versuche "SD Tabelle einfügen"-Button hinzuzufügen');

            const sendButton = document.querySelector("input[name='send']");
            if (!sendButton) {
                log("warn", 'sendButton nicht gefunden, setze Timeout');
                setTimeout(tryAdd, 1500);
                return;
            }

            // Button erstellen
            const insertButton = document.createElement("input");
            insertButton.type = "button";
            insertButton.value = "SD Tabelle einfügen";
            insertButton.className = "btn btn-confirm"; // blauer DS-Button
            insertButton.style.marginLeft = "10px";

            insertButton.addEventListener("click", () => {
                const subjectInput = document.querySelector("input[name='subject']");
                const textarea = document.getElementById("message");
                const important = document.querySelector("input[name='important']");
                if (!subjectInput || !textarea) {
                    log("error", 'subjectInput oder textarea nicht gefunden');
                    return;
                }
                subjectInput.value = "SD Tabelle";
                textarea.value = getSDTemplate() + getExplanationTemplate();
                important.checked = true;
                console.log("SD Tabelle aus Template erstellt");
            });

            // Button einfügen
            if (sendButton) sendButton.parentNode.insertBefore(insertButton, sendButton.nextSibling);

            log("info", '"SD Tabelle einfügen"-Button erfolgreich hinzugefügt');
        };

        tryAdd();
    }

    if (MODE === "new_thread") addSDTableButton();

    // ==========================
    // 0. KOORDINATEN HINZUFÜGEN
    // ==========================

    function addCoordButton() {
        const tryAdd = () => {
            log("info", 'Versuche "Koordinaten hinzufügen"-Button hinzuzufügen');

            const sendButton = document.querySelector("input[name='send']");
            if (!sendButton) return setTimeout(tryAdd, 1500);

            if (document.querySelector(".coord-add-btn")) return;

            const btn = document.createElement("input");
            btn.type = "button";
            btn.value = "Koordinaten hinzufügen";
            btn.className = "btn btn-confirm coord-add-btn";
            btn.style.marginLeft = "10px";
            btn.onclick = openCoordPopup;

            sendButton.parentNode.insertBefore(btn, sendButton.nextSibling);

            log("info", '"Koordinaten hinzufügen"-Button erfolgreich hinzugefügt');
        };

        tryAdd();
    }
    function injectCoordPopup() {
        if (document.getElementById("coordPopup")) return;

        log("info", 'Koordinaten hinzufügen Popup generieren...');

        const html = `
        <div id="coordPopup" style="
            display:none; position:fixed; top:50%; left:50%;
            transform:translate(-50%, -50%);
            background:#f4f4f4; padding:20px; border:2px solid #444;
            border-radius:6px; z-index:9999; width:500px;
            box-shadow:0 0 15px rgba(0,0,0,0.4);
        ">
            <h3>Koordinaten einfügen</h3>

            <textarea id="coordInput" style="
                width:100%; height:120px; resize:none;
            "></textarea>

            <div id="coordResults" style="
                max-height:200px; overflow-y:auto; margin-top:10px;
                padding:5px; background:#fff; border:1px solid #ccc;
            "></div>

            <div style="text-align:right; margin-top:10px;">
                <input type="button" class="btn" id="coordCancel" value="Abbrechen">
                <input type="button" class="btn btn-confirm" id="coordConfirm" value="Übernehmen">
            </div>
        </div>
    `;

        document.body.insertAdjacentHTML("beforeend", html);
    }
    function openCoordPopup() {
        injectCoordPopup();

        const popup = document.getElementById("coordPopup");
        const input = document.getElementById("coordInput");
        const results = document.getElementById("coordResults");

        popup.style.display = "block";
        input.value = "";
        results.innerHTML = "";

        const cleanInput = input.cloneNode(true);
        input.parentNode.replaceChild(cleanInput, input);

        cleanInput.addEventListener("input", () => {
            log("info", 'Eingegebenen Text auswerten...');
            const text = cleanInput.value;

            let coords = text.match(/\b\d{3}\|\d{3}\b/g) || [];
            coords = [...new Set(coords)];

            // Eingabe sofort wieder leeren
            log("info", 'Eingabe Textfeld zurücksetzen...');
            cleanInput.value = "";

            log("info", 'Eintrag für jede Koordinate erstellen...');
            let html = "";
            coords.forEach(c => {
                html += `
                <div class="coordRow" data-coord="${c}" style="display:flex;align-items:center;margin-bottom:6px;">
                    <b>${c}</b>
                    <input type="number" min="0" value="0" class="reqVal" placeholder="REQ" style="width:80px; margin-left:10px;">
                    <input type="text" class="noteVal" placeholder="Bemerkung" style="width:200px; margin-left:10px;">
                    <span class="deleteCoord" style="color:red; cursor:pointer; margin-left:10px; font-weight:bold;">✖</span>
                </div>
            `;
            });

            results.innerHTML = html;

            // Löschen-Buttons aktivieren
            results.querySelectorAll(".deleteCoord").forEach(btn => {
                log("info", 'Eintrag löschen...');
                btn.onclick = () => btn.parentElement.remove();
            });
        });

        document.getElementById("coordCancel").onclick = () => popup.style.display = "none";
        document.getElementById("coordConfirm").onclick = handleCoordConfirm;
    }
    function tableContainsCoord(coord) {
        log("info", 'Prüfe eingegebene Koordinaten auf Duplikate in der SD Tabelle...');

        const textarea = document.getElementById("message");
        if (!textarea) {
            log("warn", 'textarea #message nicht gefunden, somit auch keine SD Tabelle...');
            return false;
        }

        const tableText = textarea.value.split("[/table]")[0];
        const safeCoord = coord.replace("|", "\\|");
        const regex = new RegExp(`\\b${safeCoord}\\b`);

        return regex.test(tableText);
    }
    function insertRowsIntoTable(rows) {
        const textarea = document.getElementById("message");
        if (!textarea) return;

        let text = textarea.value;
        const endIndex = text.lastIndexOf("[/table]");
        if (endIndex === -1) return alert("Keine Tabelle gefunden");

        let newLines = "";
        rows.forEach(r => {
            newLines += `[*] ${r.coord} [|][|][|]${r.req}[|][|][|][|][|]${r.note}\n`;
        });

        textarea.value =
            text.substring(0, endIndex) +
            newLines +
            text.substring(endIndex);
    }
    function handleCoordConfirm() {
        const rows = document.querySelectorAll(".coordRow");
        let newRows = [];

        for (const row of rows) {
            const coord = row.dataset.coord;
            const req = row.querySelector(".reqVal").value;
            const note = row.querySelector(".noteVal").value;

            if (req === "" || req < 0 || isNaN(req)) return alert(`Fehler bei ${coord}: Requested muss eine positive Zahl sein`);

            if (tableContainsCoord(coord)) return alert(`Koordinate ${coord} existiert bereits in der Tabelle`);

            newRows.push({ coord, req, note });
        }

        insertRowsIntoTable(newRows);
        document.getElementById("coordPopup").style.display = "none";
    }

    if (MODE === "edit_post_action" || MODE === "edit_post") addCoordButton();

    // ==========================
    // 0. CALCULATE SD
    // ==========================
    function addStartButton() {
        const tryAdd = () => {
            log("info", 'Versuche "Calculate SD"-Button erfolgreich hinzuzufügen');

            const container = document.querySelector("span.postheader_right");
            if (!container) {
                log("warn", 'postheader_right nicht gefunden, setze Timeout');
                setTimeout(tryAdd, 1500);
                return;
            }

            // Button existiert bereits?
            if (container.querySelector(".calculate-sd-btn")) {
                log("warn", '"Calculate SD"-Button existiert bereits, Abbruch');
                return;
            }

            const link = document.createElement("a");
            link.textContent = "Calculate SD";
            link.classList.add(".calculate-sd-btn");

            // TW-Link-Stil + Hervorhebung
            link.style.color = "#1a4ba0";
            link.style.fontWeight = "bold";
            link.style.marginLeft = "10px";
            link.style.cursor = "pointer";
            link.style.textDecoration = "underline";

            link.addEventListener("click", async (e) => {
                e.preventDefault();
                await calculateSD();
                console.log("calculateSD ausgeführt");
            });

            container.appendChild(link);

            log("info", '"Calculate SD"-Button erfolgreich hinzugefügt');
        };

        tryAdd();
    }

    if (MODE === "edit_post_action") addStartButton();

    // ==========================
    // 1. DÖRFER AUSLESEN
    // ==========================
    function getVillageList() {
        log("info", "Suche #forum_post_list...");

        // Paar Checks, um die Tabelle in der Vorschau zu finden
        const root = document.querySelector("#forum_post_list");
        if (!root) {
            log("warn", "#forum_post_list nicht gefunden, keine Berechnung");
            return [];
        }

        const firstPost = root.querySelector("div.post");
        if (!firstPost) {
            log("warn", "Kein div.post gefunden, keine Berechnung");
            return [];
        }

        const table = firstPost.querySelector("table.vis.bbcodetable");
        if (!table) {
            log("warn", "Keine Tabelle im ersten Post gefunden, keine Berechnung");
            return [];
        }

        // Alle Zeilen aus der Tabelle auslesen
        const rows = Array.from(table.querySelectorAll("tr"));
        if (rows.length <= 1) {
            log("warn", "Keine Datenzeilen gefunden, keine Berechnung");
            return [];
        }

        // Kopfzeile entfernen
        rows.shift();

        // Spieler und Dorf IDs auslesen
        const villageList = [];
        const coordRegex = /\((\d{3}\|\d{3})\)/; // findet zB (541|472)
        const numberRegex = /^\d+$/; // nur positive ganze Zahlen

        rows.forEach((row, index) => {
            //
            const cells = row.querySelectorAll("td");
            if (cells.length !== 9) {
                log("warn", `Zeile ${index + 1}: Entspricht nicht dem Tabellformat mit 9 Spalten, Überspringe`);
                return;
            }

            //
            const anchor = cells[0].querySelector("span.village_anchor");
            if (!anchor) {
                log("warn", `Zeile ${index + 1}: Kein village_anchor gefunden, Überspringe`);
                return;
            }

            const playerId = anchor.getAttribute("data-player");
            const villageId = anchor.getAttribute("data-id");
            if (!playerId || !villageId) {
                log("warn", `Zeile ${index + 1}: Fehlende Daten (playerId oder villageId), Überspringe`);
                return;
            }

            const link = anchor.querySelector("a");
            if (!link) {
                log("warn", `Zeile ${index + 1}: Kein <a>-Element gefunden, Überspringe`);
                return;
            }

            const text = link.textContent;
            const match = text.match(coordRegex);
            if (!match) {
                log("warn", `Zeile ${index + 1}: Keine Koordinate im Text gefunden: "${text}", Überspringe`);
                return;
            }

            const coords = match[1]; // xxx|yyy

            //
            const requestedRaw = cells[3].textContent.trim();
            let requested = 0;

            if (!numberRegex.test(requestedRaw)) {
                log("warn", `Zeile ${index + 1}: Ungültige Zahl in Spalte 3: "${requestedRaw}", wird 0 gesetzt`);
                requested = 0;
            }
            else requested = parseInt(requestedRaw, 10);

            //
            villageList.push({
                playerId: playerId,
                villageId: villageId,
                disabled: null,
                tableData: { coords: coords, player: null, requested: requested, inVillage: null, onTheWay: null, needed: null, skript: null }
            });
        });

        log("info", "getVillageList Ergebnis:", villageList);
        return villageList;
    }

    // ==========================
    // 2. MITGLIEDER LADEN
    // ==========================
    async function getPlayerList() {
        log("info", "Lade members_defense Seite...");

        return new Promise(resolve => {
            $.get("/game.php", { screen: "ally", mode: "members_defense" }, function (html) {
                const doc = new DOMParser().parseFromString(html, "text/html");

                const select = doc.querySelector("select[name='player_id']");
                if (!select) {
                    log("warn", "Konnte das <select> nicht finden!, keine Berechnung");
                    resolve([]);
                    return;
                }

                const options = [...select.querySelectorAll("option")];

                const playerList = [];

                options.forEach(opt => {
                    const playerId = opt.value;
                    const name = opt.innerText.trim().replace(/\s*\(.*?\)\s*$/, ""); // entfernt z.B. (Keine Berechtigung)
                    const disabled = opt.disabled;
                    if (!playerId || name === "Mitglied auswählen") return;

                    const player = { playerId, name, disabled };
                    playerList.push(player);
                });

                log("info", "getPlayerList Ergebnis:", playerList);
                resolve(playerList);
            });
        });
    }

    // ==========================
    // 3. DÖRFER UND MITGLIEDER MERGEN
    // ==========================
    function mergeVillagePlayers(villageList, playerList) {
        log("info", "Starte merge Vorgang...");

        // Lookup-Tabelle für schnellen Zugriff
        const playerLookup = {};
        playerList.forEach(p => {
            playerLookup[p.playerId] = {
                name: p.name,
                disabled: p.disabled
            };
        });

        // Durch alle Dörfer iterieren und Namen setzen
        villageList.forEach(v => {
            const entry = playerLookup[v.playerId];

            // Hilfsfunktion
            function setTableDataDefault(errorMessage) {
                v.tableData.skript = errorMessage;
                v.tableData.inVillage = 0;
                v.tableData.onTheWay = 0;
                v.tableData.needed = 0;
            }

            // Spieler nicht im Stamm
            if (!entry) {
                v.tableData.player = "!!Nicht im Stamm!!";
                setTableDataDefault("!!Nicht im Stamm!!");
                v.disabled = true;
                log("info", `Dorf: ${v.tableData.coords}: Nicht Mitglied des Stammes`);
                return;
            }

            // Spieler im Stamm = Name setzen
            v.tableData.player = entry.name;
            log("info", `${entry.name}: Mitglied des Stammes`);

            // Wenn disabled = Hinweis setzen
            if (entry.disabled === true) {
                setTableDataDefault("Berechtigung fehlt: Unterstützung");
                log("info", `${entry.name}: Fehlende Berechtigungen. Unterstützung teilen.`);
            }

            // Setze disabled
            v.disabled = entry.disabled;
        });

        log("info", "mergeVillagePlayers Ergebnis", villageList);
        return villageList;
    }

    // ==========================
    // 4. DÖRFER NACH MITGLIED SORTIEREN
    // ==========================
    function groupVillagesByPlayer(mergedVillages) {
        log("info", "Gruppiere die Dörfer nach Spielern...");

        const villagesByPlayer = {};

        mergedVillages.forEach(v => {
            if (!villagesByPlayer[v.playerId]) {
                villagesByPlayer[v.playerId] = [];
            }
            villagesByPlayer[v.playerId].push(v);
        });

        log("info", "groupVillagesByPlayer Ergebnis:", villagesByPlayer)
        return villagesByPlayer;
    }

    // ==========================
    // 5. DEFENSES AUSLESEN, PARSEN UND BEI DEN DÖRFERN ERGÄNZEN
    // ==========================
    function loadDefenseTable(playerId) {
        return new Promise(resolve => {
            $.get("/game.php", { screen: "ally", mode: "members_defense", player_id: playerId }, function (html) {
                const doc = new DOMParser().parseFromString(html, "text/html");

                const table = doc.querySelector("#ally_content .table-responsive table");
                if (!table) {
                    log("warn", `members_defense Seite für Spieler mit ID ${playerId} konnte nicht geladen werden, keine Berechnung`);
                    resolve(null);
                    return;
                }

                resolve(table);
            });
        });
    }

    function parseDefenseTable(table) {
        const rows = Array.from(table.querySelectorAll("tr"));

        // Überprüfe, ob Bögen vorhanden sind
        const ARCHER_NAMES = ["Archer", "Bogenschütze"];
        const hasArcher = ARCHER_NAMES.some(name => rows[0].querySelector(`img[data-title*='${name}']`));

        // Kopfzeile entfernen
        rows.shift();

        // Defense Daten sammeln
        const defenseData = [];

        for (let i = 0; i < rows.length; i += 2) {
            const row1 = rows[i];
            const row2 = rows[i + 1];
            if (!row1 || !row2) continue;

            // Alle Zellen der beiden Zeilen holen
            const cells1 = row1.querySelectorAll("td");
            const cells2 = row2.querySelectorAll("td");

            // Link Text auslesen, um später Koordinaten vergleichen zu können
            const villageText = cells1[0].querySelector("a").textContent.trim() ?? null; // z.B. "Barbarendorf01 (575|514) K55"

            // Hilfsfunktionen
            function getCellNumber(cell) {
                const text = cell.textContent.trim();
                const num = parseInt(text.replace(/\./g, ""), 10);
                return num;
            }

            function calculateDefense(shift = 0) {
                const cells = shift === 0 ? cells1 : cells2;

                let num = getCellNumber(cells[3 - shift]) * UNIT_STRENGTH.speer + getCellNumber(cells[4 - shift]) * UNIT_STRENGTH.sword;

                if (hasArcher) {
                    num += getCellNumber(cells[6 - shift]) * UNIT_STRENGTH.archer;
                    num += getCellNumber(cells[10 - shift]) * UNIT_STRENGTH.heavy;
                } else {
                    num += getCellNumber(cells[8 - shift]) * UNIT_STRENGTH.heavy;
                }

                return Math.floor(num / 100);
            }

            // Defenses berechnen
            const inVillage = calculateDefense();
            const onTheWayPermission = cells2[1]?.textContent.trim() !== "?";
            if (!onTheWayPermission) log("info", "onTheWayPermission fehlt");
            const onTheWay = onTheWayPermission ? calculateDefense(2) : 0;

            //
            defenseData.push({
                villageText,
                inVillage,
                onTheWay,
                onTheWayPermission
            });
        }

        log("info", "parseDefenseTable Ergebnis:", defenseData);
        return defenseData;
    }

    async function getDefenses(villagesByPlayer) {
        log("info", "Lade members_defense Seite für alle betroffenen Mitglieder...");

        for (const playerId of Object.keys(villagesByPlayer)) {
            // Überprüfe 1. Dorf, ob Spieler ausgelesen werden kann
            const disabled = villagesByPlayer[playerId][0].disabled;
            if (disabled) {
                log("info", `Tabelle für Spieler mit ID ${playerId} kann aufgrund fehlender Berechtigungen nicht geladen werden, keine Berechnung`);
                continue;
            }

            // Wenn ja, probiere die members_defense für ihn zu laden und die Tabelle zurückzugeben
            log("info", "Lade members_defense Seite für Spieler mit ID:", playerId);
            const table = await loadDefenseTable(playerId);
            if (!table) continue;

            // Parse die Tabelle und lese die relevanten Infos aus
            log("info", "Parse defenses im Dorf und Unterwegs für Spieler mit ID:", playerId);
            const defenseData = parseDefenseTable(table);

            // Jetzt alle Dörfer dieses Spielers abarbeiten
            log("info", "defenseData ausgewertet. Arbeite alle betroffenen Dörfer ab für den Spieler mit ID", playerId);
            const villages = villagesByPlayer[playerId];

            villages.forEach(v => {
                // Finde anhand der Koordinaten das richtige Dorf
                const match = defenseData.find(dataSet => dataSet.villageText.includes(v.tableData.coords));
                if (!match) {
                    log("warn", "Kein Eintrag für Dorf", v.tableData.coords, "gefunden bei Spieler", v.tableData.player);
                    return;
                }

                // Werte eintragen
                v.tableData.inVillage = match.inVillage;
                v.tableData.onTheWay = match.onTheWay;
                if (!match.onTheWayPermission) v.tableData.skript = "Berechtigung fehlt: Eintreffende Unterstützung und zurückkehrende Truppen";
                v.tableData.needed = v.tableData.requested - v.tableData.inVillage - v.tableData.onTheWay;
            });
        }
        log("info", "getDefenses Ergebnis:", villagesByPlayer)
        return villagesByPlayer;
    }

    // ==========================
    // 6. DÖRFER NACH KOORDS SORTIEREN
    // ==========================
    function groupVillagesByKoords(villagesWithDefenses) {
        log("info", "Gruppiere die Dörfer nach Koordinaten...");

        const villagesByKoords = {};

        for (const playerId of Object.keys(villagesWithDefenses)) {
            log("info", "Gruppiere die Dörfer von dem Spieler mit ID", playerId);
            const villages = villagesWithDefenses[playerId];

            for (const v of villages) {
                const coords = v.tableData.coords; // z. B. "599|486"
                villagesByKoords[coords] = v; // komplettes Objekt übernehmen
            }
        }

        log("info", "groupVillagesByKoords Ergebnis", villagesByKoords);
        return villagesByKoords;
    }

    // ==========================
    // 7. DAS TEXTAREA ENTSPRECHEND BEFÜLLEN
    // ==========================
    function updateTextarea(villagesByCoords) {
        log("info", "Befülle Post mit Informationen...");

        const textarea = document.getElementById("message");
        if (!textarea) {
            log("warn", "Textarea #message nicht gefunden, keine Befüllung der Tabelle");
            return;
        }

        let text = textarea.value;

        // 1. Erste Tabelle finden
        const tableStart = text.indexOf("[table]");
        const tableEnd = text.indexOf("[/table]");
        if (tableStart === -1 || tableEnd === -1) {
            log("warn", "Keine Tabelle im Text gefunden, keine Befüllung der Tabelle");
            return;
        }

        const tableContent = text.substring(tableStart + 7, tableEnd).trim();

        // 2. Zeilen extrahieren
        const rows = tableContent.split("[*]").map(r => r.trim()).filter(r => r.length > 0);
        const header = rows.shift();

        // 3. Zeilen mit Infos befüllen
        const updatedRows = [];

        for (const row of rows) {
            // Spalten auftrennen
            const cols = row.split("[|]").map(c => c.trim());

            // Koords prüfen
            const coords = cols[0];
            const data = villagesByCoords[coords];
            if (!data) {
                log("warn", "Keine Daten für Koordinate:", coords);
                updatedRows.push(row);
                continue;
            }

            // Link erstellen
            const baseUrl = window.location.origin;
            const link = `[url=${baseUrl}/game.php?screen=place&mode=call&target=${data.villageId}]Link[/url]`;

            const t = data.tableData;

            // Spielername formatieren
            let playerFormatted = t.player;
            if (t.player !== "!!Nicht im Stamm!!") playerFormatted = `[player]${t.player}[/player]`;

            // Neue Spaltenwerte
            const newCols = [
                coords,
                link,
                playerFormatted,
                t.requested ?? "",
                t.inVillage ?? "",
                t.onTheWay ?? "",
                t.needed ?? "",
                t.skript ?? "",
                cols[8] ?? "" // Bemerkung unverändert
            ];

            updatedRows.push(newCols.join(" [|] "));
        }

        // 4. Neue Tabelle zusammensetzen
        const newTable =
              "[table]\n" +
              header + "\n" +
              updatedRows.map(r => "[*] " + r).join("\n") +
              "\n[/table]";

        // 5. Ersetzen im Text
        textarea.value =
            text.substring(0, tableStart) +
            newTable +
            text.substring(tableEnd + 8);
    }

    // ==========================
    // X. HAUPTFUNKTION
    // ==========================
    async function calculateSD() {
        console.log("Starte calculateSD...");

        // Lese die Koordinatenliste ein
        const villageList = getVillageList();

        // Hole Stammesmitglieder, sortiert nach Freigabe erlaubt / nicht erlaubt
        const playerList = await getPlayerList();

        // Merge die Datenquellen
        const mergedVillages = mergeVillagePlayers(villageList, playerList);

        // Strukturiere Object um damit die playerIds schneller gefunden werden
        const villagesByPlayer = groupVillagesByPlayer(mergedVillages);

        // Lese die relevanten Daten unter members_defense aus
        const villagesWithDefenses = await getDefenses(villagesByPlayer);

        // Strukturiere Object um damit die Koords schneller gefunden werden
        const villagesByKoords = groupVillagesByKoords(villagesWithDefenses);

        // Schreibe die gesammelten Informationen in den Beitrag
        updateTextarea(villagesByKoords);

    }

})();
