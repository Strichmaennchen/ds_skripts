// ==UserScript==
// @name         UI: BH Anzeige farbig
// @version      2.1.2
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/UI_BH%20Anzeige%20farbig.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/UI_BH%20Anzeige%20farbig.user.js
// @description  Zeigt die freie Bevölkerung farbig an
// @author       c1aas, Zareko, Strichmaennchen
// @match        https://*.die-staemme.de/game.php?*
// @grant        none
// ==/UserScript==

(() => {
    const COLORS = { red: 'red', orange: '#e67e00', green: 'green' };
    const THRESHOLDS = { absolute: [500, 1000, 1500], capacityRatio: [0.05, 0.10, 0.15] };

    const getColor = (free, capacity) => {
        const [red, orange, green] = THRESHOLDS.absolute.map((limit, index) =>
            Math.min(limit, capacity * THRESHOLDS.capacityRatio[index])
        );
        return free <= red ? COLORS.red : free <= orange || free < green ? COLORS.orange : COLORS.green;
    };

    const current = document.getElementById('pop_current_label');
    const max = document.getElementById('pop_max_label');
    if (current && max) {
        const used = +current.textContent;
        const capacity = +max.textContent;
        const free = capacity - used;
        current.insertAdjacentHTML('beforebegin', `<span style="color:${getColor(free, capacity)};white-space:nowrap">(${free})</span>&nbsp;`);
    }

    document.querySelectorAll('#production_table tr.nowrap').forEach(row => {
        const farmCell = row.cells[6];
        const values = farmCell?.textContent.match(/^\s*([\d.,\s\u00a0]+)\s*\/\s*([\d.,\s\u00a0]+)\s*$/);
        if (!values) return;

        const used = Number(values[1].replace(/\D/g, ''));
        const capacity = Number(values[2].replace(/\D/g, ''));
        farmCell.style.color = getColor(capacity - used, capacity);
    });
})();
