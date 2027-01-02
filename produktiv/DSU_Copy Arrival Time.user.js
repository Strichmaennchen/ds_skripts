// ==UserScript==
// @name         DSU: Copy Arrival Time
// @version      1.0.7
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/DSU_Copy%20Arrival%20Time.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/DSU_Copy%20Arrival%20Time.user.js
// @match        https://ds-ultimate.de/tools/attackPlanner/*
// @description  Copies the arrival time of a command when its Ingame link is clicked
// @author       Strichmännchen
// @grant        none
// @run-at       document-end
// ==/UserScript==

(function () {
    'use strict';

    const copy = (text) => {
        if (!text) return;
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        const copied = document.execCommand('copy');
        ta.remove();
        if (!copied && navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(text).catch(() => {});
        }
    };

    const getArrivalColumnIndex = (table) => {
        const headerRow = table?.querySelector('thead tr') || table?.querySelector('tr');
        if (!headerRow) return -1;
        return [...headerRow.cells].findIndex(cell => {
            const title = cell.textContent.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
            return title === 'ankunft' || title.startsWith('ankunftszeit');
        });
    };

    document.addEventListener('click', (e) => {
        const target = e.target instanceof Element ? e.target : e.target?.parentElement;
        const trigger = target?.closest('a[href*="screen=place"][href*="target="], a');
        if (!trigger) return;
        const isIngameLink = trigger.matches('a[href*="screen=place"][href*="target="]') ||
            trigger.textContent.trim().toLocaleLowerCase() === 'ingame';
        if (!isIngameLink) return;
        const tr = trigger.closest('tr');
        if (!tr) return;
        const arrivalIndex = getArrivalColumnIndex(tr.closest('table'));
        if (arrivalIndex < 0) return;
        const arrivalText = tr.cells[arrivalIndex]?.textContent.trim().replace(/\s+/g, ' ') || '';
        const match = arrivalText.match(/(\d{2}\.\d{2}\.\d{4})\s*(\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?)/);
        if (match) copy(`${match[1]} ${match[2]}`);
    }, true);
})();
