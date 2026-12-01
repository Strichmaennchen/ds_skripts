// ==UserScript==
// @name         DSU: Copy Arrival Time
// @version      1.0.3
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/DSU_Copy%20Arrival%20Time.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/DSU_Copy%20Arrival%20Time.user.js
// @match        https://ds-ultimate.de/tools/attackPlanner/*
// @description  Copys arrival time of command to clipboard on send button click
// @author       Strichmännchen
// @grant        none
// @run-at       document-end
// ==/UserScript==

(function () {
    'use strict';

    const copy = async (text) => {
        if (!text) return;
        try {
            await navigator.clipboard.writeText(text);
            return;
        } catch {}
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
    };

    const extractHHMMSS = (s) => {
        const m = (s || '').match(/(\d{2}:\d{2}:\d{2})/);
        return m ? m[1] : null;
    };

    document.addEventListener('click', (e) => {
        const trigger = e.target.closest('a.text-success, i.fa-play-circle, a[href*="screen=place"][href*="target="]');
        if (!trigger) return;
        const tr = trigger.closest('tr');
        if (!tr) return;
        const td = tr.querySelectorAll('td')[8]; // feste Spalte: Ankunftszeit (Index 8)
        const time = extractHHMMSS(td?.innerText || td?.textContent || '');
        if (time) copy(time);
    }, true);
})();
