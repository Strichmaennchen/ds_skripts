// ==UserScript==
// @name         Relis: Verbesserung UI
// @namespace    relis-verbesserung-ui
// @version      3.6.34
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Relis_Verbesserung%20UI.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Relis_Verbesserung%20UI.user.js
// @description  Reliquien-Inventar mit dynamischer Grid-Seitengrösse, Setup-Leiste und Hover-Aktionen.
// @match        https://*.die-staemme.de/game.php?village=*&screen=relic_*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==

(() => {
    "use strict";

    const bootStyle = document.createElement('style');
    bootStyle.id = 'relis-verbesserung-ui-bootstrap-style';
    bootStyle.textContent = `
        html:not(.relis-verbesserung-ui-ready) #page_inventory,
        html:not(.relis-verbesserung-ui-ready) #relics_container,
        html:not(.relis-verbesserung-ui-ready) #village_relic,
        html:not(.relis-verbesserung-ui-ready) #upgrade_panel {
            visibility: hidden !important;
        }
    `;
    (document.head || document.documentElement).appendChild(bootStyle);

    const appendStyle = style => (document.head || document.documentElement).appendChild(style);

    const DEFAULT_RESOURCE_FACTOR_WEIGHTS = {
        stableRecruitmentCost: 1.9,
        lootCapacity: 1.5,
        resourceProduction: 1.0,
        barracksRecruitmentCost: 0.9
    };

    const STORAGE_KEY_SETTINGS = 'relis-verbesserung-ui:settings';
    let settings = {};
    try {
        const storedSettings = JSON.parse(localStorage.getItem(STORAGE_KEY_SETTINGS) || '{}');
        if (storedSettings && typeof storedSettings === 'object' && !Array.isArray(storedSettings)) {
            settings = storedSettings;
        }
    } catch (error) {
        console.error('UI: Reliquien: Einstellungen konnten nicht gelesen werden.', error);
    }

    const SORT_LABELS = {
        'quality_desc': 'Qualität (absteigend)',
        'quality_asc': 'Qualität (aufsteigend)',
        'type': 'Typ',
        'newest': 'Neueste',
        'perfect': 'Perfekte',
        'resource_desc': 'Rohstofffaktor (gesamt)',
        'resource_only_desc': 'Rohstofffaktor (ohne Truppen)'
    };

    const clampInteger = (value, min, max, fallback) => {
        const parsed = Number.parseInt(value, 10);
        return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
    };

    const MAX_RESOURCE_FACTOR_WEIGHT = 1000000;
    const RESOURCE_FACTOR_TOOLTIP = 'Gesamt (Ressis / Truppenprod)';
    const readResourceFactorWeights = storedWeights => {
        const weights = {};
        for (const [key, defaultValue] of Object.entries(DEFAULT_RESOURCE_FACTOR_WEIGHTS)) {
            const value = storedWeights?.[key];
            weights[key] = typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_RESOURCE_FACTOR_WEIGHT
                ? value : defaultValue;
            if (value !== undefined && weights[key] !== value) {
                console.warn(`UI: Reliquien: Ungültiges Gewicht für ${key}, Standardwert wird verwendet.`);
            }
        }
        return weights;
    };

    const CONFIG = {
        columns: clampInteger(settings.columns, 4, 25, 12),
        rows: clampInteger(settings.rows, 2, 20, 6),
        defaultSort: settings.defaultSort === 'resource_asc' ? 'resource_desc'
            : Object.prototype.hasOwnProperty.call(SORT_LABELS, settings.defaultSort) ? settings.defaultSort : 'quality_desc',
        resourceFactorWeights: readResourceFactorWeights(settings.resourceFactorWeights),
        showQuickOverview: typeof settings.showQuickOverview === 'boolean' ? settings.showQuickOverview : true,
        showDiscoveredBy: typeof settings.showDiscoveredBy === 'boolean'
            ? settings.showDiscoveredBy : localStorage.getItem('relis-verbesserung-ui:show-discovered-by') !== 'false'
    };

    const saveConfig = nextConfig => {
        try {
            localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(nextConfig));
        } catch (error) {
            console.error('UI: Reliquien: Einstellungen konnten nicht gespeichert werden.', error);
            alert('Die Einstellungen konnten nicht gespeichert werden. Bitte überprüfe den Browserspeicher.');
            return false;
        }
        Object.assign(CONFIG, nextConfig);
        document.documentElement.classList.toggle('relis-verbesserung-ui-hide-discovered-by', !CONFIG.showDiscoveredBy);
        return true;
    };

    function showSaveConfirmation(message) {
        if (typeof UI !== 'undefined' && typeof UI.SuccessMessage === 'function') {
            UI.SuccessMessage(message);
        } else {
            console.warn(`UI: Reliquien: Bestätigung konnte nicht angezeigt werden: ${message}`);
        }
    }

    function calculateStatsResourceFactor(stats) {
        return stats.reduce((factor, stat) => {
            if (!stat) return factor;

            const statName = stat.name || stat.benefit?.description || '';
            const percentMatch = statName.match(/([+-]?\d+(?:[.,]\d+)?)\s*%/);
            if (!percentMatch) return factor;

            const percent = Math.abs(Number(percentMatch[1].replace(',', '.')));
            const weights = CONFIG.resourceFactorWeights;

            if (stat.effect_type === 'b_haul') {
                factor.resources += percent * weights.lootCapacity;
            } else if (['b_wood', 'b_stone', 'b_iron'].includes(stat.effect_type)) {
                factor.resources += percent * weights.resourceProduction;
            } else if (stat.effect_type === 'b_recruitment_cost' && /^Stall\s*:/i.test(statName)) {
                factor.recruitment += percent * weights.stableRecruitmentCost;
            } else if (stat.effect_type === 'b_recruitment_cost' && /^Kaserne\s*:/i.test(statName)) {
                factor.recruitment += percent * weights.barracksRecruitmentCost;
            }

            return factor;
        }, { resources: 0, recruitment: 0 });
    }

    function calculateResourceFactor(relic) {
        return calculateStatsResourceFactor(relic ? [relic.main_stat, ...(relic.sub_stats || [])] : []);
    }

    function factorSortValue(factor, sort) {
        return factor.resources + (sort === 'resource_only_desc' ? 0 : factor.recruitment);
    }

    function formatResourceFactor(factor) {
        const format = value => value.toLocaleString('de-DE', { maximumFractionDigits: 2 });
        return `${format(factor.resources + factor.recruitment)} (${format(factor.resources)} / ${format(factor.recruitment)})`;
    }

    function initResourceSort() {
        if (typeof RelicGrid === 'undefined' || typeof RelicGrid.compareStacks !== 'function' || !RelicGrid.SECTIONS) {
            console.error('UI: Reliquien: Rohstofffaktor-Sortierung ist nicht verfügbar.');
            return false;
        }
        if (RelicGrid.compareStacks.relisVerbesserungUiResourceSort) return true;

        const originalCompareStacks = RelicGrid.compareStacks;
        const compareStacks = function (sort) {
            if (sort !== 'resource_desc' && sort !== 'resource_only_desc') {
                return originalCompareStacks.call(this, sort);
            }
            const fallback = originalCompareStacks.call(this, 'quality_desc');
            return (left, right) => factorSortValue(calculateResourceFactor(right.representative), sort) -
                factorSortValue(calculateResourceFactor(left.representative), sort) || fallback(left, right);
        };
        compareStacks.relisVerbesserungUiResourceSort = true;
        RelicGrid.compareStacks = compareStacks;
        const section = sort => relic => {
            const value = factorSortValue(calculateResourceFactor(relic), sort);
            return { key: `resource-${value}`, label: `${SORT_LABELS[sort]}: ${value.toLocaleString('de-DE', { maximumFractionDigits: 2 })}` };
        };
        RelicGrid.SECTIONS.resource_desc = section('resource_desc');
        RelicGrid.SECTIONS.resource_only_desc = section('resource_only_desc');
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
        if (overview.dataset.relisVerbesserungUiOverviewInitialized === 'true') return;
        overview.dataset.relisVerbesserungUiOverviewInitialized = 'true';

        const style = document.createElement('style');
        style.textContent = `
            #page_relic_overview .relis-verbesserung-ui-overview-heading {
                display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding-right: 7px;
            }
            #page_relic_overview .relis-verbesserung-ui-overview-factor {
                color: #1f5a38; font-weight: 700; flex-shrink: 0;
            }
        `;
        appendStyle(style);

        const render = () => {
            overview.querySelectorAll('#relic_slots .relic-slot.used .description-container').forEach(description => {
                let heading = description.querySelector(':scope > .relis-verbesserung-ui-overview-heading');
                if (!heading) {
                    const name = description.querySelector(':scope > strong');
                    if (!name) return;
                    heading = document.createElement('div');
                    heading.className = 'relis-verbesserung-ui-overview-heading';
                    name.before(heading);
                    heading.appendChild(name);
                }

                const stats = [...description.querySelectorAll(':scope > div:not(.relis-verbesserung-ui-overview-heading)')]
                    .map(element => element.textContent.trim())
                    .filter(text => /^[^%]*[+-]?\d+(?:[.,]\d+)?\s*%/.test(text))
                    .map(getOverviewStat);
                let factor = heading.querySelector('.relis-verbesserung-ui-overview-factor');
                if (!stats.length) {
                    factor?.remove();
                    return;
                }
                if (!factor) {
                    factor = document.createElement('span');
                    factor.className = 'relis-verbesserung-ui-overview-factor';
                    factor.title = RESOURCE_FACTOR_TOOLTIP;
                    heading.appendChild(factor);
                }
                const text = formatResourceFactor(calculateStatsResourceFactor(stats));
                if (factor.textContent !== text) factor.textContent = text;
                const label = `Rohstofffaktor: ${text}`;
                if (factor.getAttribute('aria-label') !== label) factor.setAttribute('aria-label', label);
            });
        };
        render();
        new MutationObserver(render).observe(overview, { childList: true, characterData: true, subtree: true });
        window.addEventListener('relis-verbesserung-ui-settings-changed', render);
    }

    function initSettingsDialog() {
        const style = document.createElement('style');
        style.textContent = `
            html.relis-verbesserung-ui-hide-discovered-by .discovered_by { display: none !important; }
            #rs_settings_dialog {
                box-sizing: border-box; width: min(520px, calc(100vw - 32px)); max-height: calc(100vh - 32px);
                border: 1px solid #bca77e; border-radius: 12px; padding: 22px;
                background: #fcf6e8; color: #382919; font: 12px Verdana, sans-serif;
                box-shadow: 0 12px 40px #24170c66;
            }
            #rs_settings_dialog::backdrop { background: #21160999; }
            #rs_settings_dialog h2 { margin: 0 0 8px; font-size: 18px; color: #382919; }
            #rs_settings_dialog h3 { margin: 10px 0 2px; font-size: 14px; color: #604526; }
            #rs_settings_dialog .rs-row {
                display: flex; align-items: center; justify-content: space-between;
                gap: 16px; padding: 1px 0; font-weight: bold; color: #695139;
            }
            #rs_settings_dialog input[type="number"] {
                box-sizing: border-box; width: 120px; max-width: 40%; height: 32px; border: 1px solid #c5b28e;
                border-radius: 6px; padding: 5px 8px; background: #fffdf8; color: #302316;
                font: 12px Verdana, sans-serif;
            }
            #rs_settings_dialog input[type="checkbox"] { width: 18px; height: 18px; accent-color: #775431; }
            #rs_settings_dialog button {
                min-height: 32px; border: 1px solid #80613d; border-radius: 6px; padding: 6px 12px;
                background: #775431; color: #fffaf0; font: bold 12px Verdana, sans-serif; cursor: pointer;
            }
            #rs_settings_dialog button:hover { filter: brightness(1.12); }
            #rs_settings_dialog .rs-secondary { background: #fffaf0; color: #604526; }
            #rs_settings_dialog .rs-actions {
                display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 20px;
            }
        `;
        appendStyle(style);
        document.documentElement.classList.toggle('relis-verbesserung-ui-hide-discovered-by', !CONFIG.showDiscoveredBy);
        const dialog = document.createElement('dialog');
        dialog.id = 'rs_settings_dialog';
        dialog.setAttribute('aria-labelledby', 'rs_settings_title');
        dialog.innerHTML = `
            <h2 id="rs_settings_title">Einstellungen</h2>
            <h3>Allgemein</h3>
            <label class="rs-row">"Entdeckt von" anzeigen <input type="checkbox" id="rs_show_discovered_by"></label>
            <h3>Rohstofffaktoren</h3>
            <label class="rs-row">Rohstofffaktor Schnellübersicht <input type="checkbox" id="rs_show_quick_overview"></label>
            <label class="rs-row">Stall-Rekrutierungskosten <input type="number" id="rs_weight_stableRecruitmentCost" min="0" max="${MAX_RESOURCE_FACTOR_WEIGHT}" step="any"></label>
            <label class="rs-row">Beutekapazität <input type="number" id="rs_weight_lootCapacity" min="0" max="${MAX_RESOURCE_FACTOR_WEIGHT}" step="any"></label>
            <label class="rs-row">Rohstoffproduktion <input type="number" id="rs_weight_resourceProduction" min="0" max="${MAX_RESOURCE_FACTOR_WEIGHT}" step="any"></label>
            <label class="rs-row">Kaserne-Rekrutierungskosten <input type="number" id="rs_weight_barracksRecruitmentCost" min="0" max="${MAX_RESOURCE_FACTOR_WEIGHT}" step="any"></label>
            <div class="rs-actions">
                <button type="button" id="rs_close_settings" class="rs-secondary">Abbrechen</button>
                <button type="button" id="rs_save_weights">Speichern</button>
            </div>
        `;
        (document.body || document.documentElement).appendChild(dialog);
        if (!document.body) {
            document.addEventListener('DOMContentLoaded', () => {
                if (dialog.parentElement !== document.body) document.body?.appendChild(dialog);
            }, { once: true });
        }
        document.getElementById('rs_close_settings').addEventListener('click', () => dialog.close());
        document.getElementById('rs_save_weights').addEventListener('click', () => {
            const weights = {};
            for (const key of Object.keys(DEFAULT_RESOURCE_FACTOR_WEIGHTS)) {
                const input = document.getElementById(`rs_weight_${key}`);
                const value = input.valueAsNumber;
                if (!Number.isFinite(value) || value < 0 || value > MAX_RESOURCE_FACTOR_WEIGHT) {
                    input.setCustomValidity(`Bitte einen Wert zwischen 0 und ${MAX_RESOURCE_FACTOR_WEIGHT} eingeben.`);
                    input.reportValidity();
                    input.setCustomValidity('');
                    return;
                }
                weights[key] = value;
            }
            const showDiscoveredBy = document.getElementById('rs_show_discovered_by').checked;
            const showQuickOverview = document.getElementById('rs_show_quick_overview').checked;
            const weightsChanged = Object.keys(weights).some(key => weights[key] !== CONFIG.resourceFactorWeights[key]);
            if (!saveConfig({ ...CONFIG, resourceFactorWeights: weights, showDiscoveredBy, showQuickOverview })) return;
            dialog.close();
            window.dispatchEvent(new CustomEvent('relis-verbesserung-ui-settings-changed', { detail: { weightsChanged } }));
            showSaveConfirmation('Einstellungen gespeichert');
        });
        window.addEventListener('storage', event => {
            if (event.key !== STORAGE_KEY_SETTINGS) return;
            try {
                const updated = event.newValue ? JSON.parse(event.newValue) : {};
                const weights = readResourceFactorWeights(updated?.resourceFactorWeights);
                const weightsChanged = Object.keys(weights).some(key => weights[key] !== CONFIG.resourceFactorWeights[key]);
                CONFIG.resourceFactorWeights = weights;
                CONFIG.showDiscoveredBy = typeof updated?.showDiscoveredBy === 'boolean'
                    ? updated.showDiscoveredBy : localStorage.getItem('relis-verbesserung-ui:show-discovered-by') !== 'false';
                CONFIG.showQuickOverview = typeof updated?.showQuickOverview === 'boolean' ? updated.showQuickOverview : true;
                document.documentElement.classList.toggle('relis-verbesserung-ui-hide-discovered-by', !CONFIG.showDiscoveredBy);
                window.dispatchEvent(new CustomEvent('relis-verbesserung-ui-settings-changed', { detail: { weightsChanged } }));
            } catch (error) {
                console.error('UI: Reliquien: Einstellungen konnten nicht gelesen werden.', error);
            }
        });
    }

    function openSettingsDialog() {
        for (const key of Object.keys(DEFAULT_RESOURCE_FACTOR_WEIGHTS)) {
            document.getElementById(`rs_weight_${key}`).value = String(CONFIG.resourceFactorWeights[key]);
        }
        document.getElementById('rs_show_discovered_by').checked = CONFIG.showDiscoveredBy;
        document.getElementById('rs_show_quick_overview').checked = CONFIG.showQuickOverview;
        document.getElementById('rs_settings_dialog').showModal();
    }

    // --- 2. Docked Panels ---
    function initDockedPanels() {
        const STORAGE_KEY = 'relis-verbesserung-ui:docked-panels';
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
            #village_relic #inactive_container,
            #village_relic #remove_relic_container {
                height: auto !important;
                min-height: 39px;
                overflow: visible !important;
            }
            #village_relic #inactive_container span {
                display: inline !important;
                white-space: normal;
            }
        `;
        appendStyle(style);

        let saved = {};
        try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch { }
        const panels = [];

        const register = (id, label, defaultTop) => {
            const el = document.getElementById(id);
            if (!el) return;
            if (el.classList.contains('relic-dock') && el.querySelector(':scope > .relic-dock-handle')) return;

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
        const gridElement = document.getElementById('relics');
        if (gridElement?.dataset.relisVerbesserungUiInitialized === 'true') {
            document.documentElement.style.setProperty('--relis-verbesserung-ui-columns', String(CONFIG.columns));
            document.documentElement.style.setProperty('--relis-verbesserung-ui-rows', String(CONFIG.rows));
            return;
        }
        const updateGridDimensions = () => {
            document.documentElement.style.setProperty('--relis-verbesserung-ui-columns', String(CONFIG.columns));
            document.documentElement.style.setProperty('--relis-verbesserung-ui-rows', String(CONFIG.rows));
        };
        updateGridDimensions();

        if (!document.getElementById('relis-verbesserung-ui-relic-grid-style')) {
        const style = document.createElement('style');
        style.id = 'relis-verbesserung-ui-relic-grid-style';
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
                grid-template-columns: repeat(var(--relis-verbesserung-ui-columns, 12), minmax(0, 1fr)) !important;
                grid-template-rows: repeat(var(--relis-verbesserung-ui-rows, 6), 1fr) !important;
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
            #relis-verbesserung-ui-sort-text {
                display: inline-block;
                margin-left: 6px;
                font-weight: bold;
                color: #24190d;
            }
            #relis-verbesserung-ui-inline-settings {
                display: flex; flex-wrap: wrap; align-items: end; gap: 10px;
                background: linear-gradient(135deg, #fcf6e8, #eee0c2);
                border: 1px solid #bca77e; border-radius: 10px; padding: 12px 14px;
                margin-bottom: 8px; box-shadow: 0 2px 6px #4e33171a; color: #382919;
                font: 12px Verdana, sans-serif;
            }
            #relis-verbesserung-ui-inline-settings .rs-heading {
                align-self: center; margin-right: 4px; font-size: 13px;
            }
            #relis-verbesserung-ui-inline-settings label {
                display: flex; flex-direction: column; gap: 5px; font-weight: bold; color: #695139;
            }
            #relis-verbesserung-ui-inline-settings input, #relis-verbesserung-ui-inline-settings select {
                box-sizing: border-box; height: 32px; border: 1px solid #c5b28e;
                border-radius: 6px; padding: 5px 8px; background: #fffdf8; color: #302316;
                font: 12px Verdana, sans-serif;
            }
            #relis-verbesserung-ui-inline-settings input { width: 70px; }
            #relis-verbesserung-ui-inline-settings select { max-width: 100%; }
            #relis-verbesserung-ui-inline-settings button {
                min-height: 32px; border: 1px solid #80613d; border-radius: 6px;
                padding: 6px 12px; background: #775431; color: #fffaf0;
                font: bold 12px Verdana, sans-serif; cursor: pointer;
            }
            #relis-verbesserung-ui-inline-settings button:hover { filter: brightness(1.12); }
            #relis-verbesserung-ui-inline-settings .rs-secondary {
                background: #fffaf0; color: #604526;
            }
            #relics .relis-verbesserung-ui-tile-factor {
                position: absolute; z-index: 1; bottom: 0; left: 1px; right: 1px;
                box-sizing: border-box; padding: 2px 1px; border-radius: 3px 3px 0 0;
                background: #fff9e8e8; color: #1f5a38; text-align: center;
                font: bold clamp(7px, 0.6vw, 10px)/1.1 Verdana, sans-serif;
                overflow-wrap: anywhere; pointer-events: none;
            }
        `;
        appendStyle(style);
        }

        if (typeof RelicSystem !== 'undefined' && RelicSystem.Inventory) {
                const inv = RelicSystem.Inventory;
                initResourceFactor();
                initResourceSort();
                const pageSize = CONFIG.columns * CONFIG.rows;
                inv.relics_per_page = pageSize;

                if (inv.grid) {
                    if (typeof inv.grid.setSort === 'function') {
                        inv.grid.setSort(CONFIG.defaultSort);
                    }
                    // Grid per_page explizit setzen und UI aktualisieren
                    inv.grid.per_page = pageSize;
                }

                const gridElement = document.getElementById('relics');
                const renderTileFactors = () => {
                    if (!gridElement) return;
                    if (!CONFIG.showQuickOverview) {
                        gridElement.querySelectorAll('.relis-verbesserung-ui-tile-factor').forEach(badge => badge.remove());
                        gridElement.querySelectorAll('[title]').forEach(tile => {
                            if (tile.title === RESOURCE_FACTOR_TOOLTIP) tile.removeAttribute('title');
                        });
                        return;
                    }
                    if (typeof RelicSystem.getRelicById !== 'function') return;
                    gridElement.querySelectorAll('img[data-id]').forEach(image => {
                        const relic = RelicSystem.getRelicById(image.dataset.id);
                        if (!relic) return;
                        const tile = image.parentElement;
                        let badge = tile.querySelector(':scope > .relis-verbesserung-ui-tile-factor');
                        if (!badge) {
                            badge = document.createElement('span');
                            badge.className = 'relis-verbesserung-ui-tile-factor';
                            tile.appendChild(badge);
                        }
                        const text = formatResourceFactor(calculateResourceFactor(relic));
                        if (badge.textContent !== text) badge.textContent = text;
                        tile.title = RESOURCE_FACTOR_TOOLTIP;
                        badge.setAttribute('aria-label', `Rohstofffaktor: ${text}. ${RESOURCE_FACTOR_TOOLTIP}`);
                    });
                };
                if (gridElement) {
                    new MutationObserver(renderTileFactors).observe(gridElement, { childList: true, subtree: true });
                    window.addEventListener('relis-verbesserung-ui-settings-changed', renderTileFactors);
                }

                const controls = document.querySelector('.relic-controls');
                if (controls && !document.getElementById('relis-verbesserung-ui-inline-settings')) {
                    const settingsSpan = document.createElement('div');
                    settingsSpan.id = 'relis-verbesserung-ui-inline-settings';
                    settingsSpan.innerHTML = `
                        <strong class="rs-heading">Setup</strong>
                        <label>Spalten <input type="number" id="rs_cols" value="${CONFIG.columns}" min="4" max="25"></label>
                        <label>Zeilen <input type="number" id="rs_rows" value="${CONFIG.rows}" min="2" max="20"></label>
                        <label>Sortierung <select id="rs_sort">
                            <option value="quality_desc" ${CONFIG.defaultSort === 'quality_desc' ? 'selected' : ''}>Qualität (absteigend)</option>
                            <option value="quality_asc" ${CONFIG.defaultSort === 'quality_asc' ? 'selected' : ''}>Qualität (aufsteigend)</option>
                            <option value="type" ${CONFIG.defaultSort === 'type' ? 'selected' : ''}>Typ</option>
                            <option value="newest" ${CONFIG.defaultSort === 'newest' ? 'selected' : ''}>Neueste</option>
                            <option value="perfect" ${CONFIG.defaultSort === 'perfect' ? 'selected' : ''}>Perfekte</option>
                            <option value="resource_desc" ${CONFIG.defaultSort === 'resource_desc' ? 'selected' : ''}>Rohstofffaktor (gesamt)</option>
                            <option value="resource_only_desc" ${CONFIG.defaultSort === 'resource_only_desc' ? 'selected' : ''}>Rohstofffaktor (ohne Truppen)</option>
                        </select></label>
                        <button type="button" id="rs_save">Speichern</button>
                        <button type="button" id="rs_open_settings" class="rs-secondary">Einstellungen</button>
                    `;
                    controls.parentNode.insertBefore(settingsSpan, controls);

                    const refreshInventory = () => {
                        updateGridDimensions();
                        const newPageSize = CONFIG.columns * CONFIG.rows;
                        inv.relics_per_page = newPageSize;
                        if (inv.grid) {
                            inv.grid.per_page = newPageSize;
                            if (typeof inv.grid.setSort === 'function') inv.grid.setSort(CONFIG.defaultSort);
                        }

                        const sortSelect = document.getElementById('inventory_filter_sort');
                        if (sortSelect) sortSelect.value = CONFIG.defaultSort;
                        const sortText = document.getElementById('relis-verbesserung-ui-sort-text');
                        if (sortText) sortText.textContent = SORT_LABELS[CONFIG.defaultSort];

                        const tooltip = document.getElementById('relic-hover-details');
                        if (tooltip) tooltip.hidden = true;
                        if (typeof inv.updateUIKeepingSelection === 'function') {
                            inv.updateUIKeepingSelection();
                        } else if (typeof inv.updateUI === 'function') {
                            inv.updateUI();
                        }
                        renderTileFactors();
                    };

                    document.getElementById('rs_save').addEventListener('click', () => {
                        const columnsInput = document.getElementById('rs_cols');
                        const rowsInput = document.getElementById('rs_rows');
                        const sortInput = document.getElementById('rs_sort');
                        const nextConfig = {
                            ...CONFIG,
                            columns: clampInteger(columnsInput.value, 4, 25, CONFIG.columns),
                            rows: clampInteger(rowsInput.value, 2, 20, CONFIG.rows),
                            defaultSort: Object.prototype.hasOwnProperty.call(SORT_LABELS, sortInput.value) ? sortInput.value : 'quality_desc'
                        };
                        if (!saveConfig(nextConfig)) return;
                        columnsInput.value = String(CONFIG.columns);
                        rowsInput.value = String(CONFIG.rows);
                        refreshInventory();
                        showSaveConfirmation('Setup gespeichert');
                    });

                    document.getElementById('rs_open_settings').addEventListener('click', openSettingsDialog);
                    window.addEventListener('relis-verbesserung-ui-settings-changed', event => {
                        if (event.detail.weightsChanged) refreshInventory();
                    });
                }

                // Sortier-Text direkt hinter dem Label "Sortieren" platzieren
                const sortSelect = document.getElementById('inventory_filter_sort');
                if (sortSelect) {
                    for (const key of ['resource_desc', 'resource_only_desc']) {
                        if (![...sortSelect.options].some(option => option.value === key)) {
                            sortSelect.add(new Option(SORT_LABELS[key], key));
                        }
                    }
                    sortSelect.value = CONFIG.defaultSort;
                    const labelElem = document.querySelector('label[for="inventory_filter_sort"]');
                    if (labelElem && !document.getElementById('relis-verbesserung-ui-sort-text')) {
                        const textSpan = document.createElement('span');
                        textSpan.id = 'relis-verbesserung-ui-sort-text';
                        textSpan.textContent = SORT_LABELS[CONFIG.defaultSort] || CONFIG.defaultSort;
                        labelElem.insertAdjacentElement('afterend', textSpan);
                    }
                }

                if (typeof inv.updateUIKeepingSelection === 'function') {
                    inv.updateUIKeepingSelection();
                } else if (typeof inv.updateUI === 'function') {
                    inv.updateUI();
                }
                renderTileFactors();
        }

        const initializedGrid = document.getElementById('relics');
        if (initializedGrid) initializedGrid.dataset.relisVerbesserungUiInitialized = 'true';
    }

    // --- 4. Ressourcenfaktor in allen Reliquien-Detailansichten ---
    function initResourceFactor() {
        if (typeof RelicSystem === 'undefined' || typeof RelicSystem.getRelicDetailsDiv !== 'function') return false;

        if (!document.getElementById('relis-verbesserung-ui-resource-factor-style')) {
            const style = document.createElement('style');
            style.id = 'relis-verbesserung-ui-resource-factor-style';
            style.textContent = `
                .relis-verbesserung-ui-resource-summary {
                    border-top: 1px solid #603000;
                    margin: 4px -5px 0;
                    padding: 5px;
                }
                .relis-verbesserung-ui-resource-factor {
                    padding: 2px;
                }
                .relis-verbesserung-ui-resource-factor-value {
                    font-weight: 700;
                }
            `;
            appendStyle(style);
        }

        if (RelicSystem.getRelicDetailsDiv.relisVerbesserungUiWrapped) return true;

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
            if (!details.querySelector('.relis-verbesserung-ui-resource-factor')) {
                const factor = document.createElement('div');
                factor.className = 'relis-verbesserung-ui-resource-factor';
                factor.title = RESOURCE_FACTOR_TOOLTIP;
                const value = document.createElement('span');
                value.className = 'relis-verbesserung-ui-resource-factor-value';
                value.textContent = formatResourceFactor(calculateResourceFactor(relic));
                factor.append('Rohstofffaktor: ', value);

                const body = details.querySelector('.body');
                if (body) {
                    const summary = document.createElement('div');
                    summary.className = 'relis-verbesserung-ui-resource-summary';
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
        getRelicDetailsDivWithFactor.relisVerbesserungUiWrapped = true;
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
        appendStyle(style);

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
    initSettingsDialog();
    initOverviewResourceFactors();
    initResourceFactor();

    const getReliquienState = () => {
        const villageRelic = document.getElementById('village_relic');
        const inactive = document.getElementById('inactive_container');
        const remove = document.getElementById('remove_relic_container');
        const villageText = villageRelic?.innerText || '';
        const removeText = remove?.innerText || '';

        let state = 'equipped';
        if (inactive && getComputedStyle(inactive).display !== 'none' && /Gesperrt und inaktiv/i.test(inactive.innerText)) {
            state = 'locked_inactive';
        } else if (/Zustimmung liegt unter 100/i.test(villageText) || /Zustimmung liegt unter 100/i.test(removeText)) {
            state = 'locked_consent';
        } else if (/wieder entfernt werden/i.test(villageText) || /wieder entfernt werden/i.test(removeText)) {
            state = 'equipped_cooldown';
        } else if (/keine Reliquien ausgerüstet/i.test(villageText)) {
            state = 'unequipped';
        }
        document.documentElement.dataset.relisVerbesserungUiState = state;
        return state;
    };

    const initState = () => {
        initOverviewResourceFactors();

        const inventory = document.getElementById('page_inventory');
        const villageRelic = document.getElementById('village_relic');
        const upgradePanel = document.getElementById('upgrade_panel');
        if (!inventory || !villageRelic || !upgradePanel) return false;

        getReliquienState();
        initDockedPanels();

        if (typeof RelicSystem !== 'undefined' && RelicSystem.Inventory
            && document.querySelector('.relic-controls')
            && document.getElementById('relics')) {
            initRelicGrid();
            initHoverDetails();
        }

        const docked = [villageRelic, upgradePanel].every(el =>
            el.classList.contains('relic-dock')
            && el.querySelector(':scope > .relic-dock-handle'));
        const relicGrid = document.getElementById('relics');
        const gridReady = !!document.querySelector('.relic-controls')
            && !!relicGrid
            && !!document.getElementById('relis-verbesserung-ui-inline-settings');

        const ready = docked && gridReady;
        if (ready) {
            document.documentElement.classList.add('relis-verbesserung-ui-ready');
            bootStyle.remove();
        } else {
            document.documentElement.classList.remove('relis-verbesserung-ui-ready');
        }
        return ready;
    };

    initState();

    const retryDelays = [100, 250, 500, 1000, 2000];
    retryDelays.forEach(delay => setTimeout(initState, delay));

    let reconcileTimer = 0;
    let lastStructureSignature = '';
    const getStructureSignature = () => [
        'page_inventory', 'relics', 'relics_container', 'village_relic',
        'upgrade_panel', 'relic-filter-window', 'inactive_container', 'remove_relic_container'
    ].map(id => {
        const element = document.getElementById(id);
        return element ? `${id}:${element.getAttribute('class') || ''}:${element.hidden}` : `${id}:missing`;
    }).join('|');

    const scheduleInit = () => {
        const signature = getStructureSignature();
        if (signature === lastStructureSignature) return;
        lastStructureSignature = signature;
        clearTimeout(reconcileTimer);
        reconcileTimer = setTimeout(initState, 150);
    };
    lastStructureSignature = getStructureSignature();
    const retryMutation = new MutationObserver(scheduleInit);
    retryMutation.observe(document.documentElement, { childList: true, subtree: true });

    window.addEventListener('relis-verbesserung-ui-settings-changed', initState);
})();