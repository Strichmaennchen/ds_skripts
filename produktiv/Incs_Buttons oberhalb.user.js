// ==UserScript==
// @name         Incs: Buttons oberhalb
// @namespace    strichmaennchen.tampermonkey.incs-buttons
// @version      1.0.1
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Incs_Buttons%20oberhalb.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Incs_Buttons%20oberhalb.user.js
// @description  Zeigt die Incomings-Aktionsleiste oberhalb und kann Angriffe in zufälligen Intervallen automatisch umbenennen.
// @match        https://*.die-staemme.de/game.php*screen=overview_villages*mode=incomings*subtype=attacks*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(() => {
    "use strict";

    const STORAGE_ENABLED = "incs_buttons_auto_rename_enabled";
    const STORAGE_MINUTES = "incs_buttons_auto_rename_minutes";
    const TOP_ROW_ID = "incs-buttons-top-row";
    const TOP_SELECT_ID = "incs-buttons-top-select-all";

    function getForm() {
        return document.getElementById("incomings_form");
    }

    function getTable() {
        return document.getElementById("incomings_table");
    }

    function getBottomActionRow(table) {
        if (!table) return null;

        return [...table.rows].reverse().find(row =>
            row.querySelector("input.selectAll") ||
            row.querySelector('input[type="submit"][name="label"]')
        ) || null;
    }

    function setAllAttackCheckboxes(checked) {
        const form = getForm();
        if (!form) return;

        form.querySelectorAll('input[type="checkbox"][name^="id_"]').forEach(checkbox => {
            checkbox.checked = checked;
            checkbox.dispatchEvent(new Event("change", { bubbles: true }));
        });

        const topSelect = document.getElementById(TOP_SELECT_ID);
        if (topSelect) topSelect.checked = checked;

        const bottomSelect = form.querySelector('input.selectAll, #select_all');
        if (bottomSelect) bottomSelect.checked = checked;
    }

    function findRenameButton() {
        const form = getForm();
        if (!form) return null;

        const topRow = document.getElementById(TOP_ROW_ID);
        const topButton = topRow?.querySelector('input[type="submit"][name="label"]') ||
            topRow?.querySelector('input[name="label"]');

        return topButton || form.querySelector('input[type="submit"][name="label"]') ||
            form.querySelector('input[name="label"]');
    }

    function runAutoRename() {
        setAllAttackCheckboxes(true);

        const renameButton = findRenameButton();
        if (renameButton) {
            renameButton.click();
            console.log(`Incs: Auto Rename ausgeführt um ${new Date().toLocaleString("de-DE")}`);
        } else {
            console.warn("Incs: Auto Rename konnte nicht ausgeführt werden: Umbenennen-Button nicht gefunden.");
        }
    }

    let autoTimeout = null;
    let nextRunAt = null;

    function getMinutes() {
        const raw = localStorage.getItem(STORAGE_MINUTES);
        const parsed = Number.parseInt(raw ?? "5", 10);
        return Number.isInteger(parsed) && parsed > 0 ? parsed : 5;
    }

    function randomIntervalMinutes(minutes) {
        const varianceSeconds = Math.floor(Math.random() * 20001) - 10000;
        return Math.max(1000, minutes * 60 * 1000 + varianceSeconds);
    }

    function formatNextRun(date) {
        return date
            ? date.toLocaleString("de-DE", {
                day: "2-digit",
                month: "2-digit",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit"
            })
            : "-";
    }

    function updateNextRunDisplay() {
        const display = document.getElementById("incs-buttons-next-rename");
        if (display) {
            display.textContent = `Nächster Rename: ${formatNextRun(nextRunAt)}`;
        }
    }

    function scheduleNextRun() {
        if (autoTimeout !== null) {
            clearTimeout(autoTimeout);
            autoTimeout = null;
        }

        const enabled = localStorage.getItem(STORAGE_ENABLED) === "true";
        nextRunAt = enabled ? new Date(Date.now() + randomIntervalMinutes(getMinutes())) : null;
        updateNextRunDisplay();
        if (!enabled) return;

        const delay = nextRunAt.getTime() - Date.now();
        autoTimeout = setTimeout(() => {
            runAutoRename();
            scheduleNextRun();
        }, delay);
    }

    function createAutoControls() {
        const wrapper = document.createElement("span");
        wrapper.id = "incs-buttons-auto-controls";
        wrapper.style.cssText = "float:right;display:inline-flex;align-items:center;gap:6px;margin-left:12px;white-space:nowrap;";

        const enabled = localStorage.getItem(STORAGE_ENABLED) === "true";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.id = "incs-buttons-auto-rename";
        checkbox.checked = enabled;

        const checkboxLabel = document.createElement("label");
        checkboxLabel.htmlFor = checkbox.id;
        checkboxLabel.textContent = "Auto Rename";

        const minutesLabel = document.createElement("label");
        minutesLabel.htmlFor = "incs-buttons-auto-minutes";
        minutesLabel.textContent = "Jede";

        const minutesInput = document.createElement("input");
        minutesInput.type = "number";
        minutesInput.id = "incs-buttons-auto-minutes";
        minutesInput.min = "1";
        minutesInput.step = "1";
        minutesInput.inputMode = "numeric";
        minutesInput.value = String(getMinutes());
        minutesInput.style.cssText = "width:52px;text-align:right;";

        const suffix = document.createElement("span");
        suffix.textContent = "Minuten";

        const nextRun = document.createElement("span");
        nextRun.id = "incs-buttons-next-rename";
        nextRun.textContent = `Nächster Rename: ${formatNextRun(nextRunAt)}`;

        checkbox.addEventListener("change", () => {
            localStorage.setItem(STORAGE_ENABLED, String(checkbox.checked));
            scheduleNextRun();
        });

        minutesInput.addEventListener("change", () => {
            const minutes = Number.parseInt(minutesInput.value, 10);
            if (!Number.isInteger(minutes) || minutes < 1) {
                minutesInput.value = String(getMinutes());
                return;
            }

            localStorage.setItem(STORAGE_MINUTES, String(minutes));
            scheduleNextRun();
        });

        wrapper.append(checkbox, checkboxLabel, minutesLabel, minutesInput, suffix, nextRun);
        return wrapper;
    }

    function installTopActionRow() {
        const table = getTable();
        if (!table) return;

        const bottomRow = getBottomActionRow(table);
        if (!bottomRow) return;

        document.getElementById(TOP_ROW_ID)?.remove();

        const topRow = bottomRow.cloneNode(true);
        topRow.id = TOP_ROW_ID;

        const topSelect = topRow.querySelector("#select_all") ||
            topRow.querySelector('input.selectAll') ||
            topRow.querySelector('input[type="checkbox"]');

        if (topSelect) {
            topSelect.id = TOP_SELECT_ID;
            topSelect.removeAttribute("onclick");
            topSelect.addEventListener("change", () => {
                setAllAttackCheckboxes(topSelect.checked);
            });
        }

        topRow.querySelectorAll("[id]").forEach(element => {
            if (element.id !== TOP_SELECT_ID) {
                element.id = `incs-buttons-top-${element.id}`;
            }
        });

        const actionCell = topRow.querySelectorAll("th")[1] || topRow.lastElementChild;
        if (actionCell && !actionCell.querySelector("#incs-buttons-auto-controls")) {
            actionCell.appendChild(createAutoControls());
        }

        const headerRow = table.rows[0];
        if (headerRow) {
            headerRow.after(topRow);
        } else {
            table.tBodies[0]?.prepend(topRow);
        }
    }

    function init() {
        const table = getTable();
        if (!table) return;

        installTopActionRow();
        scheduleNextRun();

        const observer = new MutationObserver(() => {
            if (!document.getElementById(TOP_ROW_ID)) {
                installTopActionRow();
            }
        });
        observer.observe(table, { childList: true, subtree: true });
    }

    init();
})();
