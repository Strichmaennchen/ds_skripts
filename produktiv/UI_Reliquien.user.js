// ==UserScript==
// @name         UI: Reliquien
// @namespace    reliquiensrtipz
// @version      3.6.16
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/UI_Reliquien.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/UI_Reliquien.user.js
// @description  Reliquien-Inventar mit dynamischer Grid-Seitengrösse, Setup-Leiste und Hover-Aktionen.
// @match        https://*.die-staemme.de/game.php?village=*&screen=relic_*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

(() => {
    "use strict";

    const RESOURCE_FACTOR_WEIGHTS = {
        stableRecruitmentCost: 1.9,
        lootCapacity: 1.5,
        resourceProduction: 1.0,
        barracksRecruitmentCost: 0.9
    };

    const STORAGE_KEY_SETTINGS = 'reliquiensrtipz:settings';
    let settings = {};
    try {
        const storedSettings = JSON.parse(localStorage.getItem(STORAGE_KEY_SETTINGS) || '{}');
        if (storedSettings && typeof storedSettings === 'object' && !Array.isArray(storedSettings)) {
            settings = storedSettings;
        }
    } catch { }

    const SORT_LABELS = {
        'quality_desc': 'Qualität (absteigend)',
        'quality_asc': 'Qualität (aufsteigend)',
        'type': 'Typ',
        'newest': 'Neueste',
        'perfect': 'Perfekte',
        'resource_desc': 'Rohstofffaktor (absteigend)',
        'resource_asc': 'Rohstofffaktor (aufsteigend)'
    };

    const clampInteger = (value, min, max, fallback) => {
        const parsed = Number.parseInt(value, 10);
        return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
    };

    const CONFIG = {
        columns: clampInteger(settings.columns, 4, 25, 12),
        rows: clampInteger(settings.rows, 2, 20, 6),
        defaultSort: Object.prototype.hasOwnProperty.call(SORT_LABELS, settings.defaultSort) ? settings.defaultSort : 'quality_desc'
    };

    const saveSettings = () => {
        try { localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(CONFIG)); } catch { }
    };

    function calculateStatsResourceFactor(stats) {
        return stats.reduce((total, stat) => {
            if (!stat) return total;

            const statName = stat.name || stat.benefit?.description || '';
            const percentMatch = statName.match(/([+-]?\d+(?:[.,]\d+)?)\s*%/);
            if (!percentMatch) return total;

            const percent = Math.abs(Number(percentMatch[1].replace(',', '.')));
            let weight = 0;

            if (stat.effect_type === 'b_haul') {
                weight = RESOURCE_FACTOR_WEIGHTS.lootCapacity;
            } else if (['b_wood', 'b_stone', 'b_iron'].includes(stat.effect_type)) {
                weight = RESOURCE_FACTOR_WEIGHTS.resourceProduction;
            } else if (stat.effect_type === 'b_recruitment_cost' && /^Stall\s*:/i.test(statName)) {
                weight = RESOURCE_FACTOR_WEIGHTS.stableRecruitmentCost;
            } else if (stat.effect_type === 'b_recruitment_cost' && /^Kaserne\s*:/i.test(statName)) {
                weight = RESOURCE_FACTOR_WEIGHTS.barracksRecruitmentCost;
            }

            return total + percent * weight;
        }, 0);
    }

    function calculateResourceFactor(relic) {
        return relic ? calculateStatsResourceFactor([relic.main_stat, ...(relic.sub_stats || [])]) : 0;
    }

    function initResourceSort() {
        if (typeof RelicGrid === 'undefined' || typeof RelicGrid.compareStacks !== 'function' || !RelicGrid.SECTIONS) {
            console.error('UI: Reliquien: Rohstofffaktor-Sortierung ist nicht verfügbar.');
            return false;
        }
        if (RelicGrid.compareStacks.reliquiensrtipzResourceSort) return true;

        const originalCompareStacks = RelicGrid.compareStacks;
        const compareStacks = function (sort) {
            if (sort !== 'resource_desc' && sort !== 'resource_asc') {
                return originalCompareStacks.call(this, sort);
            }
            const fallback = originalCompareStacks.call(this, 'quality_desc');
            const direction = sort === 'resource_desc' ? -1 : 1;
            return (left, right) => direction * (calculateResourceFactor(left.representative) -
                calculateResourceFactor(right.representative)) || fallback(left, right);
        };
        compareStacks.reliquiensrtipzResourceSort = true;
        RelicGrid.compareStacks = compareStacks;
        const section = relic => {
            const value = calculateResourceFactor(relic).toLocaleString('de-DE', { maximumFractionDigits: 2 });
            return { key: `resource-${value}`, label: `Rohstofffaktor: ${value}` };
        };
        RelicGrid.SECTIONS.resource_desc = section;
        RelicGrid.SECTIONS.resource_asc = section;
        return true;
    }

    function getOverviewStat(name) {
        let effectType = '';
        if (/\b(?:Holz|Lehm|Eisen)produktion\b/i.test(name)) {
            effectType = 'b_wood';
        } else if (/\bBeutekapazität\b/i.test(name)) {
            effectType = 'b_haul';
        } else if (/^(?:Stall|Kaserne)\s*:.*\bRekrutierungskosten\b/i.test(name)) {
            effectType = 'b_recruitment_cost';
        }
        return { name, effect_type: effectType };
    }

    function initOverviewResourceFactors() {
        const overview = document.getElementById('page_relic_overview');
        if (!overview) return;

        const style = document.createElement('style');
        style.textContent = `
            #page_relic_overview .reliquiensrtipz-overview-heading {
                display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding-right: 7px;
            }
            #page_relic_overview .reliquiensrtipz-overview-factor {
                color: #1f5a38; font-weight: 700; flex-shrink: 0;
            }
        `;
        document.head.appendChild(style);

        const render = () => {
            overview.querySelectorAll('#relic_slots .relic-slot.used .description-container').forEach(description => {
                let heading = description.querySelector(':scope > .reliquiensrtipz-overview-heading');
                if (!heading) {
                    const name = description.querySelector(':scope > strong');
                    if (!name) return;
                    heading = document.createElement('div');
                    heading.className = 'reliquiensrtipz-overview-heading';
                    name.before(heading);
                    heading.appendChild(name);
                }

                const stats = [...description.querySelectorAll(':scope > div:not(.reliquiensrtipz-overview-heading)')]
                    .map(element => element.textContent.trim())
                    .filter(text => /^[^%]*[+-]?\d+(?:[.,]\d+)?\s*%/.test(text))
                    .map(getOverviewStat);
                let factor = heading.querySelector('.reliquiensrtipz-overview-factor');
                if (!stats.length) {
                    factor?.remove();
                    return;
                }
                if (!factor) {
                    factor = document.createElement('span');
                    factor.className = 'reliquiensrtipz-overview-factor';
                    factor.title = 'Rohstofffaktor';
                    heading.appendChild(factor);
                }
                const text = calculateStatsResourceFactor(stats).toLocaleString('de-DE', { maximumFractionDigits: 2 });
                if (factor.textContent !== text) factor.textContent = text;
                const label = `Rohstofffaktor: ${text}`;
                if (factor.getAttribute('aria-label') !== label) factor.setAttribute('aria-label', label);
            });
        };
        render();
        new MutationObserver(render).observe(overview, { childList: true, characterData: true, subtree: true });
    }

    // --- 1. Discovered By Toggle ---
    function initDiscoveredByToggle() {
        if (document.getElementById('reliquiensrtipz-discovered-by-toggle')) return;
        const nav = Array.from(document.querySelectorAll('table.vis'))
            .find(t => t.querySelector('a[href*="screen=relic_system"][href*="mode=inventory"]'));
        const row = nav?.querySelector('tr');
        if (!nav || !row) return;

        const style = document.createElement('style');
        style.textContent = `
            html.reliquiensrtipz-hide-discovered-by .discovered_by { display: none !important; }
            table.reliquiensrtipz-relic-nav { width: 100%; }
            td.reliquiensrtipz-discovered-by-cell { width: 100%; text-align: right; white-space: nowrap; }
            #reliquiensrtipz-discovered-by-toggle {
                display: inline-block; padding: 2px 6px; border: 1px solid #a78c61;
                border-radius: 8px; background: #f1e3c3; color: #6e593b;
                font: 11px Verdana, sans-serif; cursor: pointer; user-select: none;
            }
            #reliquiensrtipz-discovered-by-toggle[aria-pressed="false"] { opacity: .65; }
        `;
        document.head.appendChild(style);
        nav.classList.add('reliquiensrtipz-relic-nav');

        let visible = localStorage.getItem('reliquiensrtipz:show-discovered-by') !== 'false';
        const cell = document.createElement('td');
        cell.className = 'center reliquiensrtipz-discovered-by-cell';
        const toggle = document.createElement('span');
        toggle.id = 'reliquiensrtipz-discovered-by-toggle';
        toggle.setAttribute('role', 'button');
        toggle.tabIndex = 0;
        cell.appendChild(toggle);
        row.appendChild(cell);

        const render = () => {
            document.documentElement.classList.toggle('reliquiensrtipz-hide-discovered-by', !visible);
            toggle.setAttribute('aria-pressed', String(visible));
            toggle.textContent = visible ? 'Entdeckt von: an' : 'Entdeckt von: aus';
        };

        const toggleState = () => {
            visible = !visible;
            localStorage.setItem('reliquiensrtipz:show-discovered-by', String(visible));
            render();
        };

        toggle.addEventListener('click', toggleState);
        toggle.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleState(); }
        });
        render();
    }

    // --- 2. Docked Panels ---
    function initDockedPanels() {
        const STORAGE_KEY = 'reliquiensrtipz:docked-panels';
        const HEADER_HEIGHT = 57;

        const style = document.createElement('style');
        style.textContent = `
            .inventory-description { display: none !important; }
            :is(#village_relic, #upgrade_panel, #relic-filter-window).relic-dock {
                position: fixed; z-index: 1000; display: flex; flex-direction: column;
                align-items: stretch; gap: 4px; max-width: 100vw;
                padding: 5px; box-sizing: border-box; overflow: auto; background: #f1e3c3;
                border: 1px solid #a78c61; border-radius: 8px; box-shadow: 0 2px 5px #0002;
                font-size: 11px;
            }
            .relic-dock[hidden] { display: none !important; }
            .relic-dock-handle {
                position: sticky; top: 0; z-index: 1; width: 100%; padding: 3px 2px 4px;
                border: 0; border-bottom: 1px solid #c8b58e; background: #f1e3c3; color: #6e593b;
                font: 10px Verdana, sans-serif; text-align: left; cursor: ns-resize; user-select: none;
            }
            #village_relic.relic-dock {
                padding: 4px !important;
            }
            #village_relic.relic-dock img#village_relic_image {
                width: 70px !important;
                height: 70px !important;
                object-fit: contain;
                margin: 0 auto;
                display: block;
            }
            #village_relic .village-details-container,
            #village_relic .relic-details {
                font-size: 10px !important;
                line-height: 1.2 !important;
                padding: 0 !important;
                margin: 0 !important;
                word-break: break-word;
            }
        `;
        document.head.appendChild(style);

        let saved = {};
        try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch { }
        const panels = [];

        const register = (id, label, defaultTop) => {
            const el = document.getElementById(id);
            if (!el) return;

            const state = saved[id] || { side: 'right', top: defaultTop };
            el.classList.add('relic-dock');

            const handle = document.createElement('button');
            handle.type = 'button';
            handle.className = 'relic-dock-handle';
            handle.textContent = `⠿ ${label}`;
            el.prepend(handle);

            let drag = null;
            handle.addEventListener('pointerdown', e => {
                if (e.button !== 0) return;
                drag = { id: e.pointerId, offsetY: e.clientY - el.getBoundingClientRect().top, startSide: state.side };
                handle.setPointerCapture(e.pointerId);
                e.preventDefault();
            });

            handle.addEventListener('pointermove', e => {
                if (drag?.id !== e.pointerId) return;
                state.side = drag.startSide === 'left' ? (e.clientX >= window.innerWidth * 0.4 ? 'right' : 'left') : (e.clientX <= window.innerWidth * 0.6 ? 'left' : 'right');
                state.top = Math.max(HEADER_HEIGHT, e.clientY - drag.offsetY);
                layout();
            });

            const endDrag = () => { if (drag) { drag = null; save(); } };
            handle.addEventListener('pointerup', endDrag);
            handle.addEventListener('pointercancel', endDrag);
            handle.addEventListener('lostpointercapture', endDrag);

            panels.push({ element: el, state });
            new ResizeObserver(layout).observe(el);
        };

        const save = () => {
            const pos = {};
            panels.forEach(p => pos[p.element.id] = p.state);
            localStorage.setItem(STORAGE_KEY, JSON.stringify(pos));
        };

        const layout = () => {
            const visible = panels.filter(p => !p.element.hidden);
            visible.forEach(p => {
                p.element.style.left = p.state.side === 'left' ? '0' : 'auto';
                p.element.style.right = p.state.side === 'right' ? '0' : 'auto';
                p.element.style.top = `${p.state.top}px`;
            });
        };

        register('village_relic', 'Dorf-Reliquie', 96);
        register('upgrade_panel', 'Aufwerten', 350);

        window.addEventListener('resize', layout);
        layout();
    }

    // --- 3. Relic Grid, Inline-Setup, Grid-Grösse & Klick-Upgrade ---
    function initRelicGrid() {
        if (document.getElementById('page_relic_overview')) return;
        const updateGridDimensions = () => {
            document.documentElement.style.setProperty('--reliquiensrtipz-columns', String(CONFIG.columns));
            document.documentElement.style.setProperty('--reliquiensrtipz-rows', String(CONFIG.rows));
        };
        updateGridDimensions();

        const style = document.createElement('style');
        style.textContent = `
            html, body {
                overflow-x: hidden !important;
            }
            #page_inventory, #relics_container, .relics-grid-row {
                width: 100% !important;
                max-width: 100% !important;
                min-width: 0 !important;
                box-sizing: border-box !important;
                margin: 0 !important;
                padding: 0 !important;
            }
            .relics-grid-row > #relics {
                display: grid !important;
                grid-template-columns: repeat(var(--reliquiensrtipz-columns, 12), minmax(0, 1fr)) !important;
                grid-template-rows: repeat(var(--reliquiensrtipz-rows, 6), 1fr) !important;
                grid-auto-rows: 55px !important;
                width: 100% !important;
                max-width: 100% !important;
                height: auto !important;
                padding: 4px !important;
                box-sizing: border-box !important;
            }
            .relics-grid-row > #relics > div {
                width: 100% !important;
                height: 55px !important;
                min-width: 0 !important;
                margin: 0 !important;
                position: relative !important;
                box-sizing: border-box !important;
                cursor: pointer;
            }
            .relics-grid-row > #relics > div > img {
                display: block !important;
                width: 100% !important;
                height: 100% !important;
                object-fit: contain !important;
            }
            /* Originales Dropdown unsichtbar machen */
            .relic-controls .ui-dropdown {
                display: none !important;
            }
            /* Styling für den Text direkt hinter "Sortieren" */
            #reliquiensrtipz-sort-text {
                display: inline-block;
                margin-left: 6px;
                font-weight: bold;
                color: #24190d;
            }
            /* Styling für das Einstellungs-SPAN in einer Zeile drüber */
            #reliquiensrtipz-inline-settings {
                display: block;
                background: #f1e3c3;
                border: 1px solid #a78c61;
                padding: 4px 8px;
                margin-bottom: 6px;
                border-radius: 4px;
                font-size: 11px;
            }
            #reliquiensrtipz-inline-settings input, #reliquiensrtipz-inline-settings select {
                font-size: 11px;
                padding: 1px 3px;
                margin-right: 8px;
            }
        `;
        document.head.appendChild(style);

        const interval = setInterval(() => {
            if (typeof RelicSystem !== 'undefined' && RelicSystem.Inventory) {
                clearInterval(interval);
                const inv = RelicSystem.Inventory;
                initResourceFactor();
                if (!initResourceSort()) return;
                const pageSize = CONFIG.columns * CONFIG.rows;
                inv.relics_per_page = pageSize;

                if (inv.grid) {
                    if (typeof inv.grid.setSort === 'function') {
                        inv.grid.setSort(CONFIG.defaultSort);
                    }
                    // Grid per_page explizit setzen und UI aktualisieren
                    inv.grid.per_page = pageSize;
                }

                // Einstellungen als SPAN oberhalb der Controls einfügen
                const controls = document.querySelector('.relic-controls');
                if (controls && !document.getElementById('reliquiensrtipz-inline-settings')) {
                    const settingsSpan = document.createElement('span');
                    settingsSpan.id = 'reliquiensrtipz-inline-settings';
                    settingsSpan.innerHTML = `
                        <strong>Skript-Setup:</strong>
                        Spalten: <input type="number" id="rs_cols" value="${CONFIG.columns}" min="4" max="25" style="width: 40px;">
                        Zeilen: <input type="number" id="rs_rows" value="${CONFIG.rows}" min="2" max="20" style="width: 40px;">
                        Sortierung: <select id="rs_sort" style="width: 120px;">
                            <option value="quality_desc" ${CONFIG.defaultSort === 'quality_desc' ? 'selected' : ''}>Qualität (absteigend)</option>
                            <option value="quality_asc" ${CONFIG.defaultSort === 'quality_asc' ? 'selected' : ''}>Qualität (aufsteigend)</option>
                            <option value="type" ${CONFIG.defaultSort === 'type' ? 'selected' : ''}>Typ</option>
                            <option value="newest" ${CONFIG.defaultSort === 'newest' ? 'selected' : ''}>Neueste</option>
                            <option value="perfect" ${CONFIG.defaultSort === 'perfect' ? 'selected' : ''}>Perfekte</option>
                            <option value="resource_desc" ${CONFIG.defaultSort === 'resource_desc' ? 'selected' : ''}>Rohstofffaktor (absteigend)</option>
                            <option value="resource_asc" ${CONFIG.defaultSort === 'resource_asc' ? 'selected' : ''}>Rohstofffaktor (aufsteigend)</option>
                        </select>
                        <button id="rs_save" class="btn" style="cursor: pointer; padding: 1px 6px;">Speichern</button>
                    `;
                    controls.parentNode.insertBefore(settingsSpan, controls);

                    document.getElementById('rs_save').addEventListener('click', () => {
                        const columnsInput = document.getElementById('rs_cols');
                        const rowsInput = document.getElementById('rs_rows');
                        CONFIG.columns = clampInteger(columnsInput.value, 4, 25, CONFIG.columns);
                        CONFIG.rows = clampInteger(rowsInput.value, 2, 20, CONFIG.rows);
                        CONFIG.defaultSort = Object.prototype.hasOwnProperty.call(SORT_LABELS, document.getElementById('rs_sort').value)
                            ? document.getElementById('rs_sort').value
                            : 'quality_desc';
                        columnsInput.value = String(CONFIG.columns);
                        rowsInput.value = String(CONFIG.rows);
                        saveSettings();

                        updateGridDimensions();
                        const newPageSize = CONFIG.columns * CONFIG.rows;
                        inv.relics_per_page = newPageSize;
                        if (inv.grid) {
                            inv.grid.per_page = newPageSize;
                            if (typeof inv.grid.setSort === 'function') inv.grid.setSort(CONFIG.defaultSort);
                        }

                        const sortSelect = document.getElementById('inventory_filter_sort');
                        if (sortSelect) sortSelect.value = CONFIG.defaultSort;
                        const sortText = document.getElementById('reliquiensrtipz-sort-text');
                        if (sortText) sortText.textContent = SORT_LABELS[CONFIG.defaultSort];

                        if (typeof inv.updateUIKeepingSelection === 'function') {
                            inv.updateUIKeepingSelection();
                        } else if (typeof inv.updateUI === 'function') {
                            inv.updateUI();
                        }
                    });
                }

                // Sortier-Text direkt hinter dem Label "Sortieren" platzieren
                const sortSelect = document.getElementById('inventory_filter_sort');
                if (sortSelect) {
                    for (const key of ['resource_desc', 'resource_asc']) {
                        if (![...sortSelect.options].some(option => option.value === key)) {
                            sortSelect.add(new Option(SORT_LABELS[key], key));
                        }
                    }
                    sortSelect.value = CONFIG.defaultSort;
                    const labelElem = document.querySelector('label[for="inventory_filter_sort"]');
                    if (labelElem && !document.getElementById('reliquiensrtipz-sort-text')) {
                        const textSpan = document.createElement('span');
                        textSpan.id = 'reliquiensrtipz-sort-text';
                        textSpan.textContent = SORT_LABELS[CONFIG.defaultSort] || CONFIG.defaultSort;
                        labelElem.insertAdjacentElement('afterend', textSpan);
                    }
                }

                // UI aktualisieren, damit die neue Seitengrösse greift
                if (typeof inv.updateUI === 'function') {
                    inv.updateUI();
                }
            }
        }, 50);

    }

    // --- 4. Ressourcenfaktor in allen Reliquien-Detailansichten ---
    function initResourceFactor() {
        if (typeof RelicSystem === 'undefined' || typeof RelicSystem.getRelicDetailsDiv !== 'function') return false;

        if (!document.getElementById('reliquiensrtipz-resource-factor-style')) {
            const style = document.createElement('style');
            style.id = 'reliquiensrtipz-resource-factor-style';
            style.textContent = `
                .reliquiensrtipz-resource-summary {
                    border-top: 1px solid #603000;
                    margin: 4px -5px 0;
                    padding: 5px;
                }
                .reliquiensrtipz-resource-factor {
                    color: #1f5a38;
                    padding: 2px;
                }
                .reliquiensrtipz-resource-factor-value {
                    font-weight: 700;
                }
            `;
            document.head.appendChild(style);
        }

        if (RelicSystem.getRelicDetailsDiv.reliquiensrtipzWrapped) return true;

        const originalGetRelicDetailsDiv = RelicSystem.getRelicDetailsDiv;
        const getRelicDetailsDivWithFactor = function (relic, ...args) {
            const html = originalGetRelicDetailsDiv.call(this, relic, ...args);
            if (typeof html !== 'string') {
                console.warn('UI: Reliquien: Detailansicht konnte nicht um den Ressourcenfaktor ergänzt werden.');
                return html;
            }
            const template = document.createElement('template');
            template.innerHTML = html;

            const details = template.content.querySelector('.relic-details');
            if (!details) {
                console.warn('UI: Reliquien: Detailansicht für den Ressourcenfaktor nicht gefunden.');
                return html;
            }
            if (!details.querySelector('.reliquiensrtipz-resource-factor')) {
                const factor = document.createElement('div');
                factor.className = 'reliquiensrtipz-resource-factor';
                const value = document.createElement('span');
                value.className = 'reliquiensrtipz-resource-factor-value';
                value.textContent = calculateResourceFactor(relic).toLocaleString('de-DE', { maximumFractionDigits: 2 });
                factor.append('Rohstofffaktor: ', value);

                const body = details.querySelector('.body');
                if (body) {
                    const summary = document.createElement('div');
                    summary.className = 'reliquiensrtipz-resource-summary';
                    summary.appendChild(factor);
                    body.appendChild(summary);
                } else if (details.tagName === 'TABLE' || details.tagName === 'TBODY') {
                    const body = details.tagName === 'TABLE' ? (details.tBodies[0] || details.createTBody()) : details;
                    const row = body.insertRow();
                    const cell = row.insertCell();
                    cell.colSpan = Math.max(1, [...(body.rows[0]?.cells || [])].reduce((count, item) => count + item.colSpan, 0));
                    cell.appendChild(factor);
                } else if (details.tagName === 'TR') {
                    const cell = details.insertCell();
                    cell.appendChild(factor);
                } else {
                    details.appendChild(factor);
                }
            }

            return template.innerHTML;
        };
        getRelicDetailsDivWithFactor.reliquiensrtipzWrapped = true;
        RelicSystem.getRelicDetailsDiv = getRelicDetailsDivWithFactor;
        return true;
    }

    // --- 5. Hover Details Tooltip ---
    function initHoverDetails() {
        const grid = document.getElementById('relics');
        if (!grid || document.getElementById('relic-hover-details')) return;

        const style = document.createElement('style');
        style.textContent = `
            #selected_relic_details { display: none !important; }
            #relic-hover-details {
                position: fixed; z-index: 1001; width: auto; max-width: 320px;
                height: auto; max-height: calc(100vh - 70px); padding: 8px; box-sizing: border-box; overflow: auto;
                background: #f1e3c3; border: 1px solid #a78c61; border-radius: 7px;
                box-shadow: 0 3px 10px #0004; color: #24190d; font-size: 12px;
            }
            #relic-hover-details[hidden] { display: none; }
        `;
        document.head.appendChild(style);

        const tooltip = document.createElement('aside');
        tooltip.id = 'relic-hover-details';
        tooltip.hidden = true;
        document.body.appendChild(tooltip);

        grid.addEventListener('pointerover', e => {
            const tile = e.target.closest('#relics > div');
            if (!tile || tile.contains(e.relatedTarget)) return;

            const img = tile.querySelector('img[data-id]');
            if (!img) return;

            if (!initResourceFactor()) return;
            const relic = RelicSystem?.getRelicById?.(img.dataset.id);
            if (!relic || typeof RelicSystem.getRelicDetailsDiv !== 'function') return;

            const preview = document.createElement('div');
            preview.innerHTML = RelicSystem.getRelicDetailsDiv(relic, true, true);
            const details = preview.querySelector('.relic-details');
            if (details && details.textContent.trim()) {
                const clone = details.cloneNode(true);
                clone.querySelectorAll('script, iframe').forEach(n => n.remove());

                tooltip.replaceChildren(clone);
                tooltip.hidden = false;

                const bindAction = (selector, callback) => {
                    const button = tooltip.querySelector(selector);
                    if (!button) return;

                    button.addEventListener('click', event => {
                        event.preventDefault();
                        event.stopPropagation();
                        tooltip.hidden = true;
                        callback(button);
                    });
                };

                bindAction('#equip_button', () => RelicSystem.Inventory.RelicDetailsPanel.equipRelicClick(relic.id));
                bindAction('#add_relic_to_upgrade_panel_button', () => RelicSystem.Inventory.UpgradePanel.addRelicClick(relic.id));
                bindAction('#reroll_button', button => Premium.checkElement(button, () => RelicSystem.Inventory.RelicDetailsPanel.reRollRelic(relic.id)));
                tooltip.querySelectorAll('.relic-mark-button').forEach(button => {
                    button.addEventListener('click', event => {
                        event.preventDefault();
                        event.stopPropagation();
                        tooltip.hidden = true;
                        RelicSystem.Inventory.RelicDetailsPanel.markRelicClick(relic.id, button.dataset.mark);
                    });
                });

                const rect = tile.getBoundingClientRect();
                tooltip.style.maxWidth = '320px';
                const tooltipWidth = tooltip.getBoundingClientRect().width;
                const rightSpace = window.innerWidth - rect.right;
                const leftSpace = rect.left;
                const placeRight = rightSpace >= tooltipWidth || (leftSpace < tooltipWidth && rightSpace >= leftSpace);
                const availableSpace = placeRight ? rightSpace : leftSpace;

                if (availableSpace < tooltipWidth) {
                    tooltip.style.maxWidth = `${availableSpace}px`;
                }

                const placedWidth = tooltip.getBoundingClientRect().width;
                tooltip.style.left = `${placeRight ? rect.right : rect.left - placedWidth}px`;
                tooltip.style.top = `${Math.max(57, Math.min(rect.top, window.innerHeight - tooltip.offsetHeight - 8))}px`;
            }
        });

        const isRelicTarget = target => {
            if (!(target instanceof Element)) return false;
            const tile = target.closest('#relics > div');
            return !!tile && grid.contains(tile) && !!tile.querySelector('img[data-id]');
        };

        const hideTooltipIfLeaving = event => {
            const target = event.relatedTarget;
            if (!target || (!tooltip.contains(target) && !isRelicTarget(target))) tooltip.hidden = true;
        };
        grid.addEventListener('pointerout', hideTooltipIfLeaving);
        tooltip.addEventListener('pointerout', hideTooltipIfLeaving);
    }

    // --- Execution ---
    initDiscoveredByToggle();
    initDockedPanels();
    initRelicGrid();
    initOverviewResourceFactors();
    initResourceFactor();
    setInterval(initResourceFactor, 1000);
    initHoverDetails();
})();