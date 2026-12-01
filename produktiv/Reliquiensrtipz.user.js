// ==UserScript==
// @name         Reliquiensrtipz
// @namespace    reliquiensrtipz
// @version      3.6.0
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Reliquiensrtipz.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/Reliquiensrtipz.user.js
// @description  Reliquien-Inventar mit dynamischer Grid-Seitengrösse, Setup-Leiste, Sortier-String und Klick-Upgrade.
// @match        https://*.die-staemme.de/game.php?village=*&screen=relic_*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

(() => {
    "use strict";

    const STORAGE_KEY_SETTINGS = 'reliquiensrtipz:settings';
    const settings = JSON.parse(localStorage.getItem(STORAGE_KEY_SETTINGS) || '{}');
    const CONFIG = {
        columns: Number(settings.columns) || 12,
        rows: Number(settings.rows) || 6,
        defaultSort: settings.defaultSort || 'quality_desc'
    };

    const saveSettings = () => {
        localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(CONFIG));
    };

    const SORT_LABELS = {
        'quality_desc': 'Qualität (absteigend)',
        'quality_asc': 'Qualität (aufsteigend)',
        'type': 'Typ',
        'newest': 'Neueste',
        'perfect': 'Perfekte'
    };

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
        try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}'); } catch {}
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
                grid-template-columns: repeat(${CONFIG.columns}, minmax(0, 1fr)) !important;
                grid-template-rows: repeat(${CONFIG.rows}, 1fr) !important;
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
                        </select>
                        <button id="rs_save" class="btn" style="cursor: pointer; padding: 1px 6px;">Speichern</button>
                    `;
                    controls.parentNode.insertBefore(settingsSpan, controls);

                    document.getElementById('rs_save').addEventListener('click', () => {
                        CONFIG.columns = parseInt(document.getElementById('rs_cols').value) || 12;
                        CONFIG.rows = parseInt(document.getElementById('rs_rows').value) || 6;
                        CONFIG.defaultSort = document.getElementById('rs_sort').value;
                        saveSettings();
                        window.location.reload();
                    });
                }

                // Sortier-Text direkt hinter dem Label "Sortieren" platzieren
                const sortSelect = document.getElementById('inventory_filter_sort');
                if (sortSelect) {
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

        // Klick-Event für das direkte Übertragen ins Aufwerten-Panel
        const gridContainer = document.getElementById('relics');
        if (gridContainer) {
            gridContainer.addEventListener('click', e => {
                const img = e.target.closest('img[data-id]');
                if (!img) return;

                const relicId = img.dataset.id;
                const gridPanel = RelicSystem?.Inventory?.RelicsGridPanel;

                if (gridPanel) {
                    if (gridPanel.selected_relic_id == relicId) {
                        if (typeof gridPanel.deselectRelic === 'function') {
                            gridPanel.deselectRelic();
                        }
                    } else {
                        if (typeof gridPanel.selectInventoryRelic === 'function') {
                            gridPanel.selectInventoryRelic(relicId);
                        }
                    }

                    setTimeout(() => {
                        const upgradeBtn = document.getElementById('add_relic_to_upgrade_panel_button');
                        if (upgradeBtn) {
                            upgradeBtn.click();
                        } else if (RelicSystem?.Inventory?.UpgradePanel && typeof RelicSystem.Inventory.UpgradePanel.addRelicClick === 'function') {
                            RelicSystem.Inventory.UpgradePanel.addRelicClick({ target: img });
                        }
                    }, 30);
                }
            });
        }
    }

    // --- 4. Hover Details Tooltip ---
    function initHoverDetails() {
        const grid = document.getElementById('relics');
        const selectedDetails = document.getElementById('selected_relic_details');
        if (!grid || !selectedDetails || document.getElementById('relic-hover-details')) return;

        const style = document.createElement('style');
        style.textContent = `
            #selected_relic_details { display: none !important; }
            #relic-hover-details {
                position: fixed; z-index: 1001; width: auto; max-width: 300px;
                height: auto; max-height: none; padding: 8px; box-sizing: border-box; overflow: visible;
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

        let hoveredId = null;

        grid.addEventListener('pointerover', e => {
            const tile = e.target.closest('#relics > div');
            if (!tile || tile.contains(e.relatedTarget)) return;

            const img = tile.querySelector('img[data-id]');
            if (!img) return;

            hoveredId = img.dataset.id;
            if (!tile.classList.contains('relic-selected')) {
                const gridPanel = RelicSystem?.Inventory?.RelicsGridPanel;
                if (gridPanel && typeof gridPanel.selectInventoryRelic === 'function') {
                    gridPanel.selectInventoryRelic(hoveredId);
                }
            }

            const details = selectedDetails.querySelector('.relic-details');
            if (details && details.textContent.trim()) {
                const clone = details.cloneNode(true);
                clone.querySelectorAll('.buttons, script, iframe').forEach(n => n.remove());

                tooltip.replaceChildren(clone);
                tooltip.hidden = false;

                const rect = tile.getBoundingClientRect();
                tooltip.style.left = `${Math.max(8, Math.min(rect.right + 8, window.innerWidth - 310))}px`;
                tooltip.style.top = `${Math.max(57, Math.min(rect.top, window.innerHeight - tooltip.offsetHeight - 8))}px`;
            }
        });

        grid.addEventListener('pointerout', e => {
            if (!e.relatedTarget || !grid.contains(e.relatedTarget)) {
                tooltip.hidden = true;
                hoveredId = null;
            }
        });
    }

    // --- Execution ---
    initDiscoveredByToggle();
    initDockedPanels();
    initRelicGrid();
    initHoverDetails();
})();
