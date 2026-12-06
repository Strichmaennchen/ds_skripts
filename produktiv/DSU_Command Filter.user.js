// ==UserScript==
// @name         DSU: Command Filter
// @version      1.0.1
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/DSU_Command%20Filter.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/DSU_Command%20Filter.user.js
// @match        https://ds-ultimate.de/tools/attackPlanner/*
// @description  Enables to filter through the DSU plan
// @author       Strichmännchen
// @grant        none
// @run-at       document-start
// ==/UserScript==

(function () {
    'use strict';

    const TABLE_SELECTOR = '#data1';
    const TABLE_WRAPPER_SELECTOR = '#data1_wrapper';

    const PAGE_SIZE = 200;
    const MAX_PAGES = 1000;
    const PROGRESS_FALLBACK_TOTAL = 2000;
    const FILTER_DELAY = 200;

    const TOOLBAR_ID = 'tm-attack-filter-toolbar';
    const LOADED_COUNT_ID = 'tm-loaded-count';
    const FILTERED_COUNT_ID = 'tm-filtered-count';
    const SELECTED_COUNT_ID = 'tm-selected-count';
    const GLOBAL_SEARCH_ID = 'tm-global-search';
    const RESET_BUTTON_ID = 'tm-reset-filters';
    const STYLE_ID = 'tm-attack-filter-style';

    const TEXT_FILTER_COLUMNS = new Set([
        'Start village',
        'Startdorf',
        'Attacker',
        'Angreifer',
        'Target village',
        'Zieldorf',
        'Defender',
        'Verteidiger',
        'Send time',
        'Abschickzeit',
        'Arrival time',
        'Ankunftszeit',
        'Countdown',
        'Restzeit'
    ]);

    const DROPDOWN_FILTER_COLUMNS = {
        Unit: {
            selector: 'select[name="slowest_unit"]',
            emptyLabel: 'Alle Einheiten'
        },
        Einheit: {
            selector: 'select[name="slowest_unit"]',
            emptyLabel: 'Alle Einheiten'
        },
        Type: {
            selector: 'select[name="type"]',
            emptyLabel: 'Alle Typen'
        },
        Typ: {
            selector: 'select[name="type"]',
            emptyLabel: 'Alle Typen'
        }
    };

    let LOCAL_TABLE = null;
    let AJAX_URL = null;
    let ORIGINAL_PARAMS = null;
    let TOTAL_ATTACKS = 0;
    let TOTAL_AVAILABLE_ATTACKS = 0;

    let refreshRunning = false;
    let toolbarObserver = null;
    let liveSyncTimer = null;
    let liveSyncPending = false;


    // ==================================================
    // START
    // ==================================================

    installStyles();
    cleanDataTablesStorage();
    startToolbarReservation();
    installEditPatchWithRetry();
    waitForTable();


    // ==================================================
    // CSS
    // ==================================================

    function installStyles() {
        if (document.getElementById(STYLE_ID)) {
            return;
        }

        const style = document.createElement('style');

        style.id = STYLE_ID;

        style.textContent = `
            /*
             * Native DataTables-Suche ausblenden.
             * Unsere globale Suche übernimmt diese Funktion.
             */
            ${TABLE_WRAPPER_SELECTOR} .dt-search,
            ${TABLE_WRAPPER_SELECTOR} .dataTables_filter {
                display: none !important;
            }

            #${TOOLBAR_ID} {
                min-height: 54px;
                box-sizing: border-box;

                display: flex;
                align-items: center;
                flex-wrap: wrap;

                gap: 12px;

                width: 100%;

                padding: 9px 12px;
                margin: 8px 0;

                border: 1px solid rgba(120, 120, 120, 0.35);
                border-radius: 4px;

                background: rgba(245, 247, 250, 0.90);

                color: #263445;
                font-size: 13px;
            }

            #${TOOLBAR_ID} .tm-count {
                display: inline-flex;
                align-items: center;
                flex: 0 0 auto;

                min-height: 32px;

                white-space: nowrap;
            }

            #${TOOLBAR_ID} .tm-count-group {
                display: inline-flex;
                align-items: center;
                flex: 0 0 auto;
                flex-wrap: nowrap;
                gap: 8px;
                min-height: 32px;
                white-space: nowrap;
            }

            #${TOOLBAR_ID} .tm-count-separator {
                flex: 0 0 auto;
                opacity: 0.65;
                white-space: nowrap;
            }

            #${LOADED_COUNT_ID} {
                min-width: 135px;
                font-weight: 600;
            }

            #${FILTERED_COUNT_ID} {
                min-width: 145px;
            }

            #${SELECTED_COUNT_ID} {
                min-width: 145px;
            }

            #${TOOLBAR_ID} .tm-toolbar-spacer {
                flex: 1 1 40px;
                min-width: 20px;
            }

            #${TOOLBAR_ID} .tm-global-search-group {
                display: inline-flex;
                align-items: center;

                gap: 7px;

                margin: 0;

                white-space: nowrap;
            }

            #${GLOBAL_SEARCH_ID} {
                width: min(280px, 42vw);
                min-width: 150px;
                height: 32px;

                box-sizing: border-box;

                padding: 5px 9px;

                border: 1px solid #b8c2ce;
                border-radius: 4px;

                background: #fff;
                color: #263445;

                font-size: 13px;

                outline: none;
            }

            #${RESET_BUTTON_ID} {
                min-height: 32px;

                padding: 5px 11px;

                border: 1px solid #aeb8c4;
                border-radius: 4px;

                background: #fff;
                color: #2f3e50;

                font-size: 13px;
                font-weight: 600;

                cursor: pointer;

                white-space: nowrap;
            }

            #${TOOLBAR_ID}.tm-loading {
                border-color: #4385d5;
                background: rgba(225, 238, 252, 0.94);
            }

            #${TOOLBAR_ID}.tm-error {
                border-color: #dc3545;
                background: rgba(248, 215, 218, 0.94);
            }

            .tm-filter-row th {
                padding: 5px 3px !important;

                background: rgba(242, 245, 248, 0.92);

                vertical-align: middle !important;
            }

            .tm-column-filter {
                width: 100%;
                min-width: 65px;
                max-width: 190px;
                height: 30px;

                box-sizing: border-box;

                padding: 4px 7px;

                border: 1px solid #b8c2ce;
                border-radius: 4px;

                background: #fff;
                color: #263445;

                font-size: 12px;

                outline: none;
            }

            @media (max-width: 720px) {

                #${TOOLBAR_ID} {
                    align-items: stretch;
                }

                #${TOOLBAR_ID} .tm-toolbar-spacer {
                    display: none;
                }

                #${TOOLBAR_ID} .tm-count-group {
                    flex: 1 1 100%;
                    max-width: 100%;
                    min-width: 0;
                    overflow-x: auto;
                }

                #${TOOLBAR_ID} .tm-global-search-group {
                    width: 100%;
                }

                #${GLOBAL_SEARCH_ID} {
                    flex: 1 1 auto;
                    width: auto;
                }
            }
        `;

        (document.head || document.documentElement)
            .appendChild(style);
    }


    // ==================================================
    // TOOLBAR SOFORT RESERVIEREN
    // ==================================================

    function startToolbarReservation() {
        let attempts = 0;

        const timer = window.setInterval(() => {
            attempts++;

            const tableElement =
                  document.querySelector(TABLE_SELECTOR);

            if (tableElement) {
                ensureToolbar(tableElement);
                installToolbarObserver();

                window.clearInterval(timer);
                return;
            }

            if (attempts >= 1200) {
                window.clearInterval(timer);

            }
        }, 25);
    }


    function installToolbarObserver() {
        if (
            toolbarObserver ||
            !document.body
        ) {
            return;
        }

        toolbarObserver =
            new MutationObserver(() => {
            const tableElement =
                  document.querySelector(TABLE_SELECTOR);

            if (!tableElement) {
                return;
            }

            ensureToolbar(tableElement);
        });

        toolbarObserver.observe(
            document.body,
            {
                childList: true,
                subtree: true
            }
        );
    }


    function ensureToolbar(tableElement) {
        let toolbar =
            document.getElementById(TOOLBAR_ID);

        const targetParent =
              tableElement.parentNode;

        if (!targetParent) {
            return null;
        }

        if (!toolbar) {
            toolbar = createToolbar();
        }

        /*
         * DataTables kann beim Neuaufbau den Wrapper verändern.
         * Toolbar deshalb bei Bedarf wieder direkt vor #data1 setzen.
         */
        if (
            toolbar.parentNode !== targetParent ||
            toolbar.nextElementSibling !== tableElement
        ) {
            targetParent.insertBefore(
                toolbar,
                tableElement
            );
        }

        return toolbar;
    }


    function createToolbar() {
        const toolbar =
              document.createElement('div');

        toolbar.id = TOOLBAR_ID;


        // --------------------------------------------------
        // Geladene Angriffe
        // --------------------------------------------------

        const loadedCount =
              document.createElement('span');

        loadedCount.id = LOADED_COUNT_ID;
        loadedCount.className = 'tm-count';

        loadedCount.textContent =
            formatLoadingProgress(0);


        // --------------------------------------------------
        // Gefilterte Angriffe
        // --------------------------------------------------

        const filteredCount =
              document.createElement('span');

        filteredCount.id = FILTERED_COUNT_ID;
        filteredCount.className = 'tm-count';

        filteredCount.textContent =
            '0 Angriffe gefiltert';

        const selectedCount =
              document.createElement('span');

        selectedCount.id = SELECTED_COUNT_ID;
        selectedCount.className = 'tm-count';
        selectedCount.textContent = '0 Zeilen ausgewählt';

        const countGroup =
              document.createElement('div');

        countGroup.className = 'tm-count-group';

        const firstSeparator =
              document.createElement('span');

        firstSeparator.className = 'tm-count-separator';
        firstSeparator.textContent = '·';
        firstSeparator.setAttribute('aria-hidden', 'true');

        const secondSeparator =
              document.createElement('span');

        secondSeparator.className = 'tm-count-separator';
        secondSeparator.textContent = '·';
        secondSeparator.setAttribute('aria-hidden', 'true');

        countGroup.append(
            loadedCount,
            firstSeparator,
            filteredCount,
            secondSeparator,
            selectedCount
        );


        // --------------------------------------------------
        // Flexibler Abstand
        // --------------------------------------------------

        const spacer =
              document.createElement('span');

        spacer.className =
            'tm-toolbar-spacer';


        // --------------------------------------------------
        // Globale Suche
        // --------------------------------------------------

        const searchGroup =
              document.createElement('label');

        searchGroup.className =
            'tm-global-search-group';

        const searchLabel =
              document.createElement('span');

        searchLabel.textContent =
            'Globale Suche:';

        const globalSearch =
              document.createElement('input');

        globalSearch.id =
            GLOBAL_SEARCH_ID;

        globalSearch.type =
            'search';

        globalSearch.placeholder =
            'Alle Spalten durchsuchen ...';

        globalSearch.setAttribute(
            'aria-label',
            'Alle Spalten durchsuchen'
        );


        // --------------------------------------------------
        // Filter zurücksetzen
        // --------------------------------------------------

        const resetButton =
              document.createElement('button');

        resetButton.id =
            RESET_BUTTON_ID;

        resetButton.type =
            'button';

        // ASCII-only source literal prevents mojibake when the userscript is
        // loaded through a browser/injection path with a wrong source encoding.
        resetButton.textContent =
            'Alle Filter zur\u00fccksetzen';

        resetButton.disabled = true;
        resetButton.style.opacity = '0.55';
        resetButton.style.cursor = 'default';


        // --------------------------------------------------
        searchGroup.append(
            searchLabel,
            globalSearch
        );

        toolbar.append(
            countGroup,
            spacer,
            searchGroup,
            resetButton
        );


        // --------------------------------------------------
        // Globale Suche
        // --------------------------------------------------

        globalSearch.addEventListener(
            'input',
            debounce(() => {
                if (!LOCAL_TABLE) {
                    return;
                }

                LOCAL_TABLE
                    .search(globalSearch.value)
                    .draw();
            })
        );


        // --------------------------------------------------
        // Reset
        // --------------------------------------------------

        resetButton.addEventListener(
            'click',
            resetAllFilters
        );


        // --------------------------------------------------
        return toolbar;
    }


    // ==================================================
    // TOOLBAR STATUS
    // ==================================================

    function formatLoadingProgress(
    loaded,
     total = PROGRESS_FALLBACK_TOTAL
    ) {
        const safeLoaded =
              Number.isFinite(loaded) ? loaded : 0;

        const safeTotal =
              Number.isFinite(total) && total > 0
              ? Math.max(total, safeLoaded)
              : Math.max(PROGRESS_FALLBACK_TOTAL, safeLoaded);

        return `${safeLoaded.toLocaleString('de-DE')}/` +
            `${safeTotal.toLocaleString('de-DE')} ` +
            'Angriffen geladen';
    }


    function updateToolbarLoadingProgress(
    loaded,
     total
    ) {
        const loadedCount =
              document.getElementById(LOADED_COUNT_ID);

        if (loadedCount) {
            loadedCount.textContent =
                formatLoadingProgress(loaded, total);
        }
    }

    function setToolbarLoading(
    message = formatLoadingProgress(0)
    ) {
        const toolbar =
              document.getElementById(TOOLBAR_ID);

        const loadedCount =
              document.getElementById(LOADED_COUNT_ID);

        const filteredCount =
              document.getElementById(FILTERED_COUNT_ID);

        toolbar?.classList.remove('tm-error');
        toolbar?.classList.add('tm-loading');

        if (loadedCount) {
            loadedCount.textContent = message;
        }

        if (filteredCount) {
            filteredCount.textContent =
                'Aktualisierung läuft ...';
        }

    }


    function setToolbarError(message) {
        const toolbar =
              document.getElementById(TOOLBAR_ID);

        const loadedCount =
              document.getElementById(LOADED_COUNT_ID);

        const filteredCount =
              document.getElementById(FILTERED_COUNT_ID);

        toolbar?.classList.remove('tm-loading');
        toolbar?.classList.add('tm-error');

        if (loadedCount) {
            loadedCount.textContent = message;
        }

        if (filteredCount) {
            filteredCount.textContent =
                'Aktualisierung fehlgeschlagen';
        }

    }


    function updateToolbarCounts() {
        if (!LOCAL_TABLE) {
            return;
        }

        const currentTotal =
              LOCAL_TABLE.rows().count();

        if (currentTotal !== TOTAL_ATTACKS) {
            TOTAL_ATTACKS = currentTotal;
            TOTAL_AVAILABLE_ATTACKS = currentTotal;
        }

        const toolbar =
              document.getElementById(TOOLBAR_ID);

        const loadedCount =
              document.getElementById(LOADED_COUNT_ID);

        const filteredCount =
              document.getElementById(FILTERED_COUNT_ID);

        const selectedCountElement =
              document.getElementById(SELECTED_COUNT_ID);

        const resetButton =
              document.getElementById(RESET_BUTTON_ID);

        const info =
              LOCAL_TABLE.page.info();

                const selectedCount =
              LOCAL_TABLE
                .rows({ selected: true })
                .count();

        toolbar?.classList.remove(
            'tm-loading',
            'tm-error'
        );

        if (loadedCount) {
            loadedCount.textContent =
                formatLoadingProgress(
                    TOTAL_ATTACKS,
                    TOTAL_AVAILABLE_ATTACKS || TOTAL_ATTACKS
                );
        }

        if (filteredCount) {
            filteredCount.textContent =
                `${info.recordsDisplay.toLocaleString('de-DE')} ` +
                'Angriffe gefiltert';
        }

        if (selectedCountElement) {
                        const selectedLabel =
                                    selectedCount === 1
                                    ? 'Zeile ausgewählt'
                                    : 'Zeilen ausgewählt';

            selectedCountElement.textContent =
                                `${selectedCount.toLocaleString('de-DE')} ` +
                                selectedLabel;
        }

        if (resetButton) {
            const active =
                  filtersActive();

            resetButton.disabled =
                !active;

            resetButton.style.opacity =
                active ? '1' : '0.55';

            resetButton.style.cursor =
                active ? 'pointer' : 'default';
        }

    }


    function filtersActive() {
        if (!LOCAL_TABLE) {
            return false;
        }

        if (LOCAL_TABLE.search()) {
            return true;
        }

        let active = false;

        LOCAL_TABLE
            .columns()
            .every(function () {
            if (this.search()) {
                active = true;
            }
        });

        return active;
    }


    // ==================================================
    // ALLE FILTER ZURÜCKSETZEN
    // ==================================================

    function resetAllFilters() {
        if (!LOCAL_TABLE) {
            return;
        }

        const globalSearch =
              document.getElementById(
                  GLOBAL_SEARCH_ID
              );

        if (globalSearch) {
            globalSearch.value = '';
        }

        document
            .querySelectorAll(
            '.tm-filter-row input, ' +
            '.tm-filter-row select'
        )
            .forEach(control => {
            control.value = '';
        });

        LOCAL_TABLE.search('');

        LOCAL_TABLE
            .columns()
            .every(function () {
            this.search('');
        });

        LOCAL_TABLE.draw();
    }


    // ==================================================
    // DATATABLES STATE
    // ==================================================

    function cleanDataTablesStorage() {
        [
            window.localStorage,
            window.sessionStorage
        ].forEach(storage => {
            try {
                const keys = [];

                for (
                    let index = 0;
                    index < storage.length;
                    index++
                ) {
                    const key =
                          storage.key(index);

                    if (
                        key &&
                        /datatables/i.test(key)
                    ) {
                        keys.push(key);
                    }
                }

                keys.forEach(key => {
                    storage.removeItem(key);
                });

            } catch (error) {
            }
        });
    }


    // ==================================================
    // EDIT PATCH
    // ==================================================

    function patchOriginalEditFunction() {
        const originalEdit =
              window.edit;

        if (
            typeof originalEdit !==
            'function'
        ) {
            return false;
        }

        if (
            originalEdit
            .__tmAttackFilterPatched
        ) {
            return true;
        }

        const originalSource =
              originalEdit.toString();

        /*
         * Nur die veraltete table-Referenz ersetzen.
         *
         * Original:
         * table.row('#' + id).data()
         *
         * Neu:
         * $('#data1').DataTable().row('#' + id).data()
         */
        const patchedSource =
              originalSource.replace(
                  /\btable\s*\.\s*row\s*\(/,
                  "$('#data1').DataTable().row("
              );

        if (
            patchedSource ===
            originalSource
        ) {
            return false;
        }

        try {
            const patchedEdit =
                  window.eval(
                      `(${patchedSource})`
                );

            patchedEdit
                .__tmAttackFilterPatched =
                true;

            patchedEdit
                .__tmOriginalEdit =
                originalEdit;

            window.edit =
                patchedEdit;

            return true;

        } catch (error) {
            return false;
        }
    }


    function installEditPatchWithRetry() {
        let attempts = 0;

        const timer =
              window.setInterval(() => {
                  attempts++;

                  if (
                      patchOriginalEditFunction()
                  ) {
                      window.clearInterval(
                          timer
                      );

                      return;
                  }

                  if (attempts >= 100) {
                      window.clearInterval(
                          timer
                      );

                  }

              }, 200);
    }


    // ==================================================
    // DATEN MANUELL NEU LADEN
    // ==================================================

    async function refreshAttackPlan(
    silent = false
    ) {
        if (
            refreshRunning ||
            !LOCAL_TABLE ||
            !AJAX_URL ||
            !ORIGINAL_PARAMS
        ) {
            return;
        }

        refreshRunning = true;

        if (!silent) {
            setToolbarLoading();
        }

        try {
            /*
             * Aktuellen Zustand merken.
             */
            const state =
                  captureTableState();

            /*
             * Server komplett neu abfragen.
             */
            const newRows =
                  await fetchAllAttacks(
                      AJAX_URL,
                      ORIGINAL_PARAMS
                  );

            /*
             * Zeilen-IDs wieder korrekt vorbereiten.
             * DT_RowData bleibt dabei unangetastet.
             */
            prepareRowIds(newRows);

            TOTAL_ATTACKS =
                newRows.length;

            /*
             * Bestehende lokale DataTable durch die
             * aktuellen Serverdaten ersetzen.
             */
            LOCAL_TABLE.clear();

            LOCAL_TABLE.rows.add(
                newRows
            );

            /*
             * Filter, Suche und Sortierung wieder anwenden.
             */
            restoreTableState(state);

            LOCAL_TABLE.draw();

            /*
             * Wenn die bisherige Seite nach Delete noch existiert,
             * wieder dorthin springen.
             */
            const pageInfo =
                  LOCAL_TABLE.page.info();

            if (
                state.page >= 0 &&
                state.page < pageInfo.pages
            ) {
                LOCAL_TABLE
                    .page(state.page)
                    .draw('page');
            }

            applyIdsToCurrentRows();

            /*
             * Sicherheitshalber Edit-Patch beibehalten.
             */
            patchOriginalEditFunction();

            updateToolbarCounts();

        } catch (error) {
            setToolbarError(
                `Fehler beim Laden: ${error.message}`
            );

        } finally {
            refreshRunning = false;

            if (liveSyncPending) {
                scheduleLiveServerSync();
            }
        }
    }


    function captureTableState() {
        const columnFilters = [];

        document
            .querySelectorAll(
            '.tm-filter-row input, ' +
            '.tm-filter-row select'
        )
            .forEach(control => {
            const columnIndex =
                  Number(
                      control.dataset.column
                  );

            if (
                !Number.isInteger(
                    columnIndex
                )
            ) {
                return;
            }

            columnFilters.push({
                columnIndex,
                value:
                control.value,
                isSelect:
                control.tagName ===
                'SELECT'
            });
        });

        return {
            globalSearch:
            LOCAL_TABLE.search(),

            order:
            LOCAL_TABLE.order(),

            page:
            LOCAL_TABLE.page(),

            columnFilters
        };
    }


    function restoreTableState(state) {
        /*
         * Sortierung
         */
        LOCAL_TABLE.order(
            state.order
        );

        /*
         * Globale Suche
         */
        LOCAL_TABLE.search(
            state.globalSearch
        );

        const globalSearch =
              document.getElementById(
                  GLOBAL_SEARCH_ID
              );

        if (globalSearch) {
            globalSearch.value =
                state.globalSearch;
        }

        /*
         * Alte Column-Search-States entfernen.
         */
        LOCAL_TABLE
            .columns()
            .every(function () {
            this.search('');
        });

        /*
         * Spaltenfilter wiederherstellen.
         */
        for (
            const filter
            of state.columnFilters
        ) {
            const control =
                  document.querySelector(
                      `.tm-filter-row ` +
                      `[data-column="${filter.columnIndex}"]`
                );

            if (control) {
                control.value =
                    filter.value;
            }

            if (!filter.value) {
                continue;
            }

            if (filter.isSelect) {
                applyDropdownColumnSearch(
                    LOCAL_TABLE,
                    filter.columnIndex,
                    filter.value
                );

                continue;
            }

            LOCAL_TABLE
                .column(
                filter.columnIndex
            )
                .search(
                filter.value,
                false,
                true
            );
        }
    }


    // ==================================================
    // AUF DATATABLE WARTEN
    // ==================================================

    function waitForTable() {
        let attempts = 0;

        const timer =
              window.setInterval(() => {
                  attempts++;

                  const tableElement =
                        document.querySelector(
                            TABLE_SELECTOR
                        );

                  if (tableElement) {
                      ensureToolbar(
                          tableElement
                      );
                  }

                  const ready =
                        window.jQuery &&
                        jQuery.fn?.DataTable &&
                        jQuery.fn.DataTable
                  .isDataTable(
                      TABLE_SELECTOR
                  );

                  if (ready) {
                      window.clearInterval(
                          timer
                      );

                      initializeGlobalFiltering();

                      return;
                  }

                  if (attempts >= 400) {
                      window.clearInterval(
                          timer
                      );

                      setToolbarError(
                          'DataTable wurde nicht gefunden.'
                      );
                  }

              }, 250);
    }


    // ==================================================
    // ALLGEMEINE HILFSFUNKTIONEN
    // ==================================================

    function debounce(
    callback,
     delay = FILTER_DELAY
    ) {
        let timer;

        return function (...args) {
            window.clearTimeout(
                timer
            );

            timer =
                window.setTimeout(() => {
                callback.apply(
                    this,
                    args
                );
            }, delay);
        };
    }


    function escapeRegex(value) {
        const text =
              String(value ?? '');

        if (
            jQuery.fn.dataTable?.util &&
            typeof jQuery.fn
            .dataTable
            .util
            .escapeRegex ===
            'function'
        ) {
            return jQuery.fn
                .dataTable
                .util
                .escapeRegex(text);
        }

        return text.replace(
            /[.*+?^${}()|[\]\\]/g,
            '\\$&'
        );
    }


    function getHeaderTitle(header) {
        if (!header) {
            return '';
        }

        /*
         * DataTables 2 legt den Titel normalerweise in
         * .dt-column-title ab. Je nach DataTables-Version bzw.
         * Browser kann dieser Wrapper jedoch fehlen. Dann liefert
         * querySelector(...).textContent einfach keinen Titel und
         * addColumnFilters() erzeugt folglich keine Filterfelder.
         */
        const titleElement =
            header.querySelector('.dt-column-title');

        const rawTitle =
            titleElement?.textContent ||
            header.getAttribute('data-title') ||
            header.getAttribute('aria-label') ||
            header.textContent ||
            '';

        return rawTitle
            .replace(/\u00a0/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }


    function installLiveActionBridge() {
        if (!LOCAL_TABLE) {
            return;
        }

        const localAjax =
              LOCAL_TABLE.ajax;

        if (
            localAjax &&
            typeof localAjax.reload ===
            'function' &&
            !localAjax.reload
            .__tmLiveActionBridge
        ) {
            const originalReload =
                  localAjax.reload;

            const localReload =
                  function (
              callback,
               resetPaging
                  ) {
                      LOCAL_TABLE.draw(
                          resetPaging === false
                          ? false
                          : true
                      );

                      if (
                          typeof callback ===
                          'function'
                      ) {
                          callback(
                              LOCAL_TABLE
                          );
                      }

                      return LOCAL_TABLE;
                  };

            localReload
                .__tmLiveActionBridge =
                true;

            localReload
                .__tmOriginalReload =
                originalReload;

            localAjax.reload =
                localReload;
        }

        if (
            window.jQuery &&
            !window.jQuery(document)
            .data('tm-live-action-bridge')
        ) {
            window.jQuery(document)
                .data(
                    'tm-live-action-bridge',
                    true
                )
                .on(
                    'ajaxSuccess.tmAttackFilter',
                    function (
                event,
                 xhr,
                 settings,
                 response
                    ) {
                        applyLiveActionResponse(
                            settings,
                            response
                        );
                    }
                );
        }

        installAxiosActionBridge();

        try {
            if (
                window.table &&
                window.table !== LOCAL_TABLE
            ) {
                window.__tmOriginalAttackTable =
                    window.table;
            }

            window.table = LOCAL_TABLE;
        } catch (error) {
            // Seitenvariable ist möglicherweise nicht beschreibbar.
        }

        installSelectionAndDeleteBridge();
    }


    function installSelectionAndDeleteBridge() {
        const selectAll =
              document.querySelector(
                  `${TABLE_SELECTOR} .selectAll`
              );

        if (selectAll && window.jQuery) {
            window.jQuery(selectAll)
                .off('click')
                .on(
                    'click.tmAttackFilter',
                    function () {
                        if (this.checked) {
                            LOCAL_TABLE
                                .rows()
                                .select();
                        } else {
                            LOCAL_TABLE
                                .rows()
                                .deselect();
                        }
                    }
                );
        }

        const massDestroy =
              document.querySelector(
                  `${TABLE_SELECTOR} .confirm-massDestroy`
              );

        if (!massDestroy || !window.jQuery) {
            return;
        }

        const massDestroyControl =
              window.jQuery(massDestroy);

        if (
            typeof massDestroyControl.confirmation ===
                'function' &&
            !massDestroyControl.data('bs.confirmation')
        ) {
            massDestroyControl.confirmation();
        }

        massDestroyControl
            .off('confirmed')
            .on(
                'confirmed.bs.confirmation.tmAttackFilter',
                function () {
                    const ids = [];

                    LOCAL_TABLE
                        .rows({ selected: true })
                        .data()
                        .each(row => {
                            const id =
                                  normalizeAttackId(
                                      row.id
                                  );

                            if (id) {
                                ids.push(id);
                            }
                        });

                    const route =
                          window.location.pathname
                        .match(
                            /\/attackPlanner\/(\d+)\/edit\/([^/]+)/
                        );

                    if (!ids.length || !route || !window.axios) {
                        return;
                    }

                    window.axios
                        .delete(
                            '/tools/attackPlanner/' +
                            'attackListItem/massDestroy',
                            {
                                data: {
                                    id: route[1],
                                    key: decodeURIComponent(
                                        route[2]
                                    ),
                                    ids
                                }
                            }
                        )
                        .catch(error => {
                            setToolbarError(
                                `Fehler beim Löschen: ${error.message}`
                            );
                        });
                }
            );
    }


    function installAxiosActionBridge() {
        const axios = window.axios;

        if (
            !axios ||
            axios.__tmLiveActionBridge
        ) {
            return;
        }

        ['post', 'patch', 'delete']
            .forEach(method => {
            if (typeof axios[method] !== 'function') {
                return;
            }

            const original =
                  axios[method];

            axios[method] =
                function (...args) {
                return original
                    .apply(this, args)
                    .then(response => {
                        applyAxiosActionResponse(
                            method,
                            args,
                            response
                        );

                        return response;
                    });
            };
        });

        axios.__tmLiveActionBridge = true;
    }


    function getAxiosActionSettings(
    method,
     args
    ) {
        const config =
              args[1] || {};

        return {
            url: args[0],
            type: method,
            data: config?.data ?? config
        };
    }


    function applySubmittedUnitEdit(settings) {
        const match =
              String(settings?.url || '')
                .match(/\/attackListItem\/(\d+)/);

        if (!match || !LOCAL_TABLE) {
            return false;
        }

        const formData =
              settings.data instanceof URLSearchParams
              ? settings.data
              : new URLSearchParams(
                  String(settings.data ?? '')
              );

        const unitCode =
              formData.get('slowest_unit');

        if (unitCode === null) {
            return false;
        }

        const row =
              LOCAL_TABLE.row(
                  `#${normalizeAttackId(match[1])}`
              );

        if (!row.length) {
            return false;
        }

        const rowData = row.data();

        rowData.slowest_unit =
            resolveDropdownFilterValue(
                'Unit',
                unitCode
            );

        rowData.DT_RowData = {
            ...(rowData.DT_RowData || {}),
            slowest_unit: Number(unitCode)
        };

        row.data(rowData);
        LOCAL_TABLE.draw(false);
        applyIdsToCurrentRows();
        updateToolbarCounts();

        return true;
    }


    function removeLocalRows(ids) {
        if (!LOCAL_TABLE) {
            return false;
        }

        let changed = false;

        ids.forEach(id => {
            const row =
                  LOCAL_TABLE.row(
                      `#${id}`
                  );

            if (row.length) {
                row.remove();
                changed = true;
            }
        });

        if (changed) {
            LOCAL_TABLE.draw(false);
            applyIdsToCurrentRows();
            updateToolbarCounts();
        }

        return changed;
    }


    function scheduleLiveServerSync() {
        liveSyncPending = true;

        window.clearTimeout(
            liveSyncTimer
        );

        liveSyncTimer =
            window.setTimeout(() => {
                liveSyncTimer = null;

                if (refreshRunning) {
                    return;
                }

                liveSyncPending = false;
                refreshAttackPlan(true);
            }, 250);
    }


    function applyAxiosActionResponse(
    method,
     args,
     response
    ) {
        if (!LOCAL_TABLE) {
            return;
        }

        const settings =
              getAxiosActionSettings(
                  method,
                  args
              );

        const actionText =
              getActionText(settings);

        const url =
              String(settings.url || '');

        if (method === 'patch') {
            applySubmittedUnitEdit(settings);
        }

        if (
            method === 'delete' &&
            /\/attackListItem\/\d+/.test(url)
        ) {
            const match =
                  url.match(
                      /\/attackListItem\/(\d+)/
                  );

            if (match) {
                removeLocalRows(
                    new Set([
                        normalizeAttackId(
                            match[1]
                        )
                    ])
                );
            }
        } else if (
            /massDestroy|destroyOutdated|destroySent|\/clear\//
                .test(url)
        ) {
            if (/\/clear\//.test(url)) {
                LOCAL_TABLE.clear().draw(false);
                updateToolbarCounts();
            } else {
                const ids =
                      getActionIds(settings);

                if (ids.size) {
                    removeLocalRows(ids);
                }
            }
        }

        const responseRows =
              collectResponseRows(
                  response?.data
              );

        if (responseRows.length) {
            responseRows.forEach(rowData => {
                prepareRowIds([rowData]);

                const id =
                      getAttackId(rowData);

                if (!id) {
                    return;
                }

                const row =
                      LOCAL_TABLE.row(
                          `#${id}`
                      );

                if (row.length) {
                    row.data(rowData);
                } else {
                    LOCAL_TABLE.row.add(rowData);
                }
            });

            LOCAL_TABLE.draw(false);
            applyIdsToCurrentRows();
            updateToolbarCounts();
        }

        if (
            /attackListItem|multiedit|destroy|clear|sendattack|title\//i
                .test(actionText)
        ) {
            scheduleLiveServerSync();
        }
    }


    function getActionText(settings) {
        return [
            settings?.url,
            settings?.type,
            settings?.data
        ]
            .map(value => String(value ?? ''))
            .join(' ')
            .toLowerCase();
    }


    function getActionIds(settings) {
        const values = [
            settings?.url,
            settings?.data
        ]
            .map(value => String(value ?? ''))
            .join(' ');

        const ids = new Set();

        const configuredIds =
              settings?.data?.ids;

        if (Array.isArray(configuredIds)) {
            configuredIds.forEach(value => {
                const id =
                      normalizeAttackId(value);

                if (id) {
                    ids.add(id);
                }
            });
        }

        const patterns = [
            /(?:sendattack|edit|destroy|delete|remove|update)\s*\(\s*["']?(\d+)/gi,
            /(?:attack[_-]?id|attackId|id)\s*[=:]\s*["']?(\d+)/gi
        ];

        patterns.forEach(pattern => {
            let match;

            while ((match = pattern.exec(values))) {
                const id =
                      normalizeAttackId(match[1]);

                if (id) {
                    ids.add(id);
                }
            }
        });

        return ids;
    }


    function collectResponseRows(response) {
        const candidates = [
            response?.data,
            response?.row,
            response?.attack,
            response?.attackData,
            response?.attacks
        ];

        const rows = [];

        candidates.forEach(candidate => {
            if (Array.isArray(candidate)) {
                rows.push(...candidate);
            } else if (
                candidate &&
                typeof candidate === 'object'
            ) {
                rows.push(candidate);
            }
        });

        return rows.filter(isLikelyAttackRow);
    }


    function isLikelyAttackRow(row) {
        if (!row || typeof row !== 'object' || !getAttackId(row)) {
            return false;
        }

        // Axios/jQuery responses also contain objects such as {id, message}
        // or {success}.  They are not DataTables rows and must not be passed
        // to row.data(), otherwise DataTables can throw while creating an
        // attack.  A real attack row contains the list id and row fields.
        return Boolean(
            row.attack_list_id ||
            row.DT_RowId && (
                row.start_village_id ||
                row.target_village_id ||
                row.arrival_time ||
                row.send_time
            )
        );
    }


    function applyLiveActionResponse(
    settings,
     response
    ) {
        if (!LOCAL_TABLE) {
            return;
        }

        const actionText =
              getActionText(settings);

        const requestMethod =
              String(
                  settings?.type ||
                  settings?.method ||
                  'GET'
              ).toUpperCase();

        if (
            ['GET', 'HEAD', 'OPTIONS']
                .includes(requestMethod)
        ) {
            return;
        }

        const isDeleteAction =
              /destroy|delete|remove/.test(
                  actionText
              );

        let changed = false;

        if (isDeleteAction) {
            getActionIds(settings)
                .forEach(id => {
                    const row =
                          LOCAL_TABLE.row(
                              `#${id}`
                          );

                    if (row.length) {
                        row.remove();
                        changed = true;
                    }
                });
        }

        collectResponseRows(response)
            .forEach(rowData => {
                prepareRowIds([rowData]);

                const id =
                      getAttackId(rowData);

                if (!id) {
                    return;
                }

                const existing =
                      LOCAL_TABLE.row(
                          `#${id}`
                      );

                if (existing.length) {
                    existing.data(rowData);
                } else {
                    LOCAL_TABLE.row.add(rowData);
                }

                changed = true;
            });

        if (changed) {
            LOCAL_TABLE.draw(false);
            applyIdsToCurrentRows();
            updateToolbarCounts();
        }

        if (
            /attackListItem|multiedit|destroy|clear|sendattack|title\//i
                .test(actionText)
        ) {
            scheduleLiveServerSync();
        }
    }


    function styleFilterControl(
    control
    ) {
        control.classList.add(
            'tm-column-filter'
        );

        control.addEventListener(
            'click',
            event => {
                event.stopPropagation();
            }
        );
    }


    // ==================================================
    // ZEILEN-ID
    // ==================================================

    function normalizeAttackId(value) {
        if (
            value === null ||
            value === undefined
        ) {
            return '';
        }

        const normalized =
              String(value)
        .replace(/^#/, '')
        .replace(
            /^row[_-]?/i,
            ''
        )
        .trim();

        return /^\d+$/.test(
            normalized
        )
            ? normalized
        : '';
    }


    function extractAttackIdFromText(
    value
    ) {
        const text =
              String(value ?? '');

        const match =
              text.match(
                  /(?:sendattack|edit|destroy)\s*\(\s*["']?(\d+)["']?\s*\)/i
              );

        return match?.[1] || '';
    }


    function collectStringFragments(
    value,
     result,
     depth = 0
    ) {
        if (
            value === null ||
            value === undefined ||
            depth > 5
        ) {
            return;
        }

        if (
            typeof value ===
            'string' ||
            typeof value ===
            'number'
        ) {
            result.push(
                String(value)
            );

            return;
        }

        if (
            Array.isArray(value)
        ) {
            value.forEach(item => {
                collectStringFragments(
                    item,
                    result,
                    depth + 1
                );
            });

            return;
        }

        if (
            typeof value ===
            'object'
        ) {
            Object.values(value)
                .forEach(item => {
                collectStringFragments(
                    item,
                    result,
                    depth + 1
                );
            });
        }
    }


    function getAttackId(rowData) {
        if (!rowData) {
            return '';
        }

        const candidates = [
            rowData.DT_RowId,
            rowData.id,
            rowData.attack_id,
            rowData.attackId,
            rowData._attackId
        ];

        for (
            const candidate
            of candidates
        ) {
            const id =
                  normalizeAttackId(
                      candidate
                  );

            if (id) {
                return id;
            }
        }

        const fragments = [];

        collectStringFragments(
            rowData,
            fragments
        );

        for (
            const fragment
            of fragments
        ) {
            const id =
                  extractAttackIdFromText(
                      fragment
                  );

            if (id) {
                return id;
            }
        }

        return '';
    }


    function prepareRowIds(rows) {
        rows.forEach(rowData => {
            const attackId =
                  getAttackId(rowData);

            if (
                !attackId ||
                (
                    typeof rowData !==
                    'object' ||
                    rowData === null
                )
            ) {
                return;
            }

            /*
             * DT_RowData bleibt unverändert.
             */
            rowData.DT_RowId =
                attackId;

            rowData._attackId =
                attackId;
        });
    }


    function applyAttackRowId(
    rowElement,
     rowData
    ) {
        if (
            !(
                rowElement instanceof
                HTMLElement
            )
        ) {
            return;
        }

        const attackId =
              getAttackId(rowData);

        if (!attackId) {
            return;
        }

        rowElement.id =
            attackId;

        rowElement.dataset.attackId =
            attackId;
    }


    function applyIdsToCurrentRows() {
        if (!LOCAL_TABLE) {
            return;
        }

        LOCAL_TABLE
            .rows({
            page: 'current'
        })
            .every(function () {
            const rowNode =
                  this.node();

            if (rowNode) {
                applyAttackRowId(
                    rowNode,
                    this.data()
                );
            }
        });
    }


    // ==================================================
    // TYPE / UNIT FILTERWERT
    // ==================================================

    function extractFilterValue(value) {
        if (
            value === null ||
            value === undefined
        ) {
            return '';
        }

        const text =
              String(value);

        if (!text.includes('<')) {
            return text.trim();
        }

        const container =
              document.createElement(
                  'div'
              );

        container.innerHTML =
            text;

        const image =
              container.querySelector(
                  'img'
              );

        if (image) {
            const attributeValue =
                  image.getAttribute(
                      'data-content'
                  ) ||
                  image.getAttribute(
                      'alt'
                  ) ||
                  image.getAttribute(
                      'title'
                  ) ||
                  image.getAttribute(
                      'data-original-title'
                  );

            if (
                attributeValue?.trim()
            ) {
                return attributeValue
                    .trim();
            }

            const src =
                  image.getAttribute(
                      'src'
                  );

            if (src) {
                const fileName =
                      src
                .split('/')
                .pop()
                ?.split('?')[0]
                ?.split('#')[0];

                if (fileName) {
                    let decodedFileName = fileName;

                    try {
                        decodedFileName =
                            decodeURIComponent(fileName);

                    } catch {
                    }

                    return decodedFileName
                        .replace(/\.[^.]+$/, '')
                        .replace(/[_-]+/g, ' ')
                        .trim();
                }
            }
        }

        return (
            container
            .textContent
            ?.trim() ||
            ''
        );
    }


    // ==================================================
    // DROPDOWNS
    // ==================================================

    function createDropdownOption(
    sourceOption
    ) {
        const text =
              sourceOption
        .textContent
        .replace(
            /\s+/g,
            ' '
        )
        .trim();

        if (
            !text ||
            text.toLowerCase() ===
            'no data'
        ) {
            return null;
        }

        const option =
              document.createElement(
                  'option'
              );

        option.value = text;
        option.textContent = text;

        option.disabled =
            sourceOption.disabled;

        return option;
    }


    function getDropdownSource(configuration) {
        if (!configuration?.selector) {
            return null;
        }

        const sources =
              Array.from(
                  document.querySelectorAll(
                      configuration.selector
                  )
              );

        return sources.find(
            element => !element.closest('#editItemForm')
        ) || sources[0] || null;
    }


    function resolveDropdownFilterValue(title, value) {
        const filterValue =
              extractFilterValue(value);

        const source =
              getDropdownSource(
                  DROPDOWN_FILTER_COLUMNS[title]
              );

        const option =
              Array.from(source?.options || [])
                .find(sourceOption =>
                    sourceOption.value === filterValue
                );

        return option?.textContent
            .replace(/\s+/g, ' ')
            .trim() || filterValue;
    }


    function createDropdownFromSource(
    configuration
    ) {
        const source =
              getDropdownSource(configuration);

        if (!source) {
            return null;
        }

        const select =
              document.createElement(
                  'select'
              );

        const emptyOption =
              document.createElement(
                  'option'
              );

        emptyOption.value = '';

        emptyOption.textContent =
            configuration.emptyLabel;

        select.appendChild(
            emptyOption
        );

        for (
            const child
            of source.children
        ) {
            if (
                child.tagName ===
                'OPTGROUP'
            ) {
                const group =
                      document.createElement(
                          'optgroup'
                      );

                group.label =
                    child.label;

                for (
                    const sourceOption
                    of child.children
                ) {
                    if (
                        sourceOption
                        .tagName !==
                        'OPTION'
                    ) {
                        continue;
                    }

                    const option =
                          createDropdownOption(
                              sourceOption
                          );

                    if (option) {
                        group.appendChild(
                            option
                        );
                    }
                }

                if (
                    group.children.length
                ) {
                    select.appendChild(
                        group
                    );
                }

                continue;
            }

            if (
                child.tagName ===
                'OPTION'
            ) {
                const option =
                      createDropdownOption(
                          child
                      );

                if (option) {
                    select.appendChild(
                        option
                    );
                }
            }
        }

        styleFilterControl(
            select
        );

        return select;
    }


    // ==================================================
    // REQUEST PARAMETER
    // ==================================================

    function prepareRequestParams(
    originalParams,
     start,
     draw
    ) {
        const params =
              jQuery.extend(
                  true,
                  {},
                  originalParams
              );

        params.start =
            start;

        params.length =
            PAGE_SIZE;

        params.draw =
            draw;

        params.search ??= {};

        params.search.value =
            '';

        params.search.regex =
            false;

        if (
            Array.isArray(
                params.columns
            )
        ) {
            params.columns
                .forEach(column => {
                column.search ??= {};

                column.search.value =
                    '';

                column.search.regex =
                    false;
            });
        }

        return params;
    }


    // ==================================================
    // ALLE ANGRIFFE LADEN
    // ==================================================

    async function fetchAllAttacks(
    url,
     originalParams
    ) {
        const allRows = [];

        TOTAL_AVAILABLE_ATTACKS = 0;

        let start = 0;

        let draw =
            Number(
                originalParams.draw ||
                1
            ) + 1;

        let totalRecords =
            null;

        for (
            let page = 1;
            page <= MAX_PAGES;
            page++
        ) {
            const params =
                  prepareRequestParams(
                      originalParams,
                      start,
                      draw++
                  );

            const response =
                  await jQuery.ajax({
                      url,
                      type: 'GET',
                      data: params,
                      dataType: 'json',
                      cache: false
                  });

            if (
                !response ||
                !Array.isArray(
                    response.data
                )
            ) {
                throw new Error(
                    'Ungültige Serverantwort.'
                );
            }

            const rows =
                  response.data;

            allRows.push(
                ...rows
            );

            const reportedTotal =
                  Number(
                      response
                      .recordsFiltered ??
                      response
                      .recordsTotal
                  );

            if (
                Number.isFinite(
                    reportedTotal
                ) &&
                reportedTotal >=
                allRows.length
            ) {
                totalRecords =
                    reportedTotal;
            }

            updateToolbarLoadingProgress(
                allRows.length,
                totalRecords
            );

            if (!rows.length) {
                break;
            }

            if (
                totalRecords !== null &&
                allRows.length >=
                totalRecords
            ) {
                break;
            }

            if (
                totalRecords === null &&
                rows.length <
                PAGE_SIZE
            ) {
                break;
            }

            start +=
                rows.length;
        }

        if (
            totalRecords !== null &&
            allRows.length <
            totalRecords
        ) {
            throw new Error(
                `Nur ${allRows.length} von ` +
                `${totalRecords} Angriffen geladen.`
            );
        }

        TOTAL_AVAILABLE_ATTACKS =
            totalRecords || allRows.length;

        return allRows;
    }


    // ==================================================
    // TYPE / UNIT RENDERER
    // ==================================================

    function enhanceDropdownRenderers(
    options,
     headers
    ) {
        options.columns.forEach(
            (column, index) => {
                const title =
                      headers[index];

                if (
                    !(
                        title in
                        DROPDOWN_FILTER_COLUMNS
                    )
                ) {
                    return;
                }

                const originalRender =
                      column.render;

                column.render =
                    function (
                data,
                 type,
                 row,
                 meta
                ) {
                    let renderedValue =
                        data;

                    if (
                        typeof originalRender ===
                        'function'
                    ) {
                        renderedValue =
                            originalRender.call(
                            this,
                            data,
                            type ===
                            'filter'
                            ? 'display'
                            : type,
                            row,
                            meta
                        );

                    } else if (
                        originalRender &&
                        typeof originalRender ===
                        'object'
                    ) {
                        const property =
                              type ===
                              'filter'
                        ? (
                            originalRender
                            .filter ??
                            originalRender
                            .display ??
                            originalRender
                            ._
                        )
                        : (
                            originalRender[
                                type
                            ] ??
                            originalRender
                            ._
                        );

                        if (
                            typeof property ===
                            'string'
                        ) {
                            renderedValue =
                                property
                                .split('.')
                                .reduce(
                                (
                                    current,
                                    key
                                ) =>
                                current
                                ?.[key],
                                row
                            );
                        }
                    }

                    if (
                        type ===
                        'filter'
                    ) {
                        return resolveDropdownFilterValue(
                            title,
                            renderedValue
                        );
                    }

                    return renderedValue;
                };
            }
        );
    }


    // ==================================================
    // ROW CALLBACKS
    // ==================================================

    function configureRowCallbacks(
    options
    ) {
        const originalCreatedRow =
              typeof options
        .createdRow ===
              'function'
        ? options
        .createdRow
        : (
            typeof options
            .fnCreatedRow ===
            'function'
            ? options
            .fnCreatedRow
            : null
        );

        const originalRowCallback =
              typeof options
        .rowCallback ===
              'function'
        ? options
        .rowCallback
        : (
            typeof options
            .fnRowCallback ===
            'function'
            ? options
            .fnRowCallback
            : null
        );

        delete options.fnCreatedRow;
        delete options.fnRowCallback;

        options.createdRow =
            function (
        row,
         data,
         dataIndex,
         cells
        ) {
            if (
                originalCreatedRow
            ) {
                originalCreatedRow.call(
                    this,
                    row,
                    data,
                    dataIndex,
                    cells
                );
            }

            applyAttackRowId(
                row,
                data
            );
        };

        options.rowCallback =
            function (
        row,
         data
        ) {
            if (
                originalRowCallback
            ) {
                originalRowCallback
                    .apply(
                    this,
                    arguments
                );
            }

            applyAttackRowId(
                row,
                data
            );

            return row;
        };
    }


    // ==================================================
    // SPALTENFILTER
    // ==================================================

    function createTextFilter(
    dataTable,
     columnIndex,
     title
    ) {
        const input =
              document.createElement(
                  'input'
              );

        input.type =
            'search';

        input.placeholder =
            'Filtern ...';

        input.title =
            `Nach ${title} filtern`;

        input.dataset.column =
            columnIndex;

        styleFilterControl(
            input
        );

        input.addEventListener(
            'input',
            debounce(() => {
                dataTable
                    .column(
                    columnIndex
                )
                    .search(
                    input.value,
                    false,
                    true
                )
                    .draw();
            })
        );

        return input;
    }


    function createDropdownFilter(
    dataTable,
     columnIndex,
     title
    ) {
        const select =
              createDropdownFromSource(
                  DROPDOWN_FILTER_COLUMNS[
                      title
                  ]
              );

        if (!select) {
            return null;
        }

        select.dataset.column =
            columnIndex;

        select.addEventListener(
            'change',
            () => {
                const value =
                      select.value.trim();

                applyDropdownColumnSearch(
                    dataTable,
                    columnIndex,
                    value
                );

                dataTable.draw();
            }
        );

        return select;
    }


    function applyDropdownColumnSearch(
    dataTable,
     columnIndex,
     value
    ) {
        const column =
              dataTable.column(columnIndex);

        if (!value) {
            column.search('');
            return;
        }

        const dataTableMajorVersion =
              Number.parseInt(
                  jQuery.fn.dataTable?.version || '1',
                  10
              );

        if (dataTableMajorVersion >= 2) {
            const normalizedValue =
                  normalizeDropdownSearchValue(value);

            column.search(
                searchValue =>
                    normalizeDropdownSearchValue(
                        searchValue
                    ) === normalizedValue
            );
            return;
        }

        column.search(
            `^${escapeRegex(value)}$`,
            true,
            false
        );
    }


    function normalizeDropdownSearchValue(value) {
        const text =
              String(value ?? '').trim();

        const normalizeDiacritics =
              jQuery.fn.dataTable?.util?.diacritics;

        if (typeof normalizeDiacritics === 'function') {
            return normalizeDiacritics(text);
        }

        return text
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
    }


    function addColumnFilters(
    dataTable,
     tableElement
    ) {
        const thead =
              tableElement
        .querySelector(
            'thead'
        );

        if (!thead) {
            return;
        }

        thead
            .querySelector(
            '.tm-filter-row'
        )
            ?.remove();

        const filterRow =
              document.createElement(
                  'tr'
              );

        filterRow.className =
            'tm-filter-row';

        dataTable
            .columns()
            .every(
            function (
            columnIndex
            ) {
                const title =
                      getHeaderTitle(
                          this.header()
                      );

                const th =
                      document
                .createElement(
                    'th'
                );

                let control =
                    null;

                if (
                    title in
                    DROPDOWN_FILTER_COLUMNS
                ) {
                    control =
                        createDropdownFilter(
                        dataTable,
                        columnIndex,
                        title
                    );

                } else if (
                    TEXT_FILTER_COLUMNS
                    .has(title)
                ) {
                    control =
                        createTextFilter(
                        dataTable,
                        columnIndex,
                        title
                    );
                }

                if (control) {
                    th.appendChild(
                        control
                    );
                }

                filterRow
                    .appendChild(
                    th
                );
            }
        );

        thead.appendChild(
            filterRow
        );
    }


    function preserveNativeHeaderControls(tableElement) {
        const layoutEnd =
              tableElement
            ?.closest(TABLE_WRAPPER_SELECTOR)
            ?.querySelector('.dt-layout-end');

        if (layoutEnd) {
            // DataTables.destroy() removes the wrapper. Detach the original
            // DS-Ultimate controls first so sound, timer and audio settings
            // survive the local table replacement.
            layoutEnd.remove();
        }

        return layoutEnd;
    }


    function restoreNativeHeaderControls(tableElement, layoutEnd) {
        if (!layoutEnd) {
            return;
        }

        const currentLayoutEnd =
              tableElement
            ?.closest(TABLE_WRAPPER_SELECTOR)
            ?.querySelector('.dt-layout-end');

        if (currentLayoutEnd) {
            currentLayoutEnd.replaceWith(layoutEnd);
        }
    }


    // ==================================================
    // INITIALISIERUNG
    // ==================================================

    async function initializeGlobalFiltering() {
        const tableElement =
              document.querySelector(
                  TABLE_SELECTOR
              );

        if (
            !tableElement ||
            tableElement
            .dataset
            .tmGlobalFilter ===
            'loading' ||
            tableElement
            .dataset
            .tmGlobalFilter ===
            'ready'
        ) {
            return;
        }

        ensureToolbar(
            tableElement
        );

        tableElement
            .dataset
            .tmGlobalFilter =
            'loading';

        setToolbarLoading();

        const $table =
              jQuery(
                  tableElement
              );

        const originalTable =
              $table.DataTable();

        const settings =
              originalTable
        .settings()[0];

        AJAX_URL =
            originalTable
            .ajax
            .url();

        ORIGINAL_PARAMS =
            originalTable
            .ajax
            .params();

        const headers = [];

        originalTable
            .columns()
            .every(
            function (index) {
                headers[index] =
                    getHeaderTitle(
                    this.header()
                );
            }
        );

        try {
            const allRows =
                  await fetchAllAttacks(
                      AJAX_URL,
                      ORIGINAL_PARAMS
                  );

            prepareRowIds(
                allRows
            );

            TOTAL_ATTACKS =
                allRows.length;

            const options =
                  jQuery.extend(
                      true,
                      {},
                      settings.oInit ||
                      {}
                  );

            const currentOrder =
                  originalTable
            .order();

            const sendTimeColumn =
                  headers.findIndex(title =>
                      title === 'Send time' ||
                      title === 'Abschickzeit'
                  );

            if (
                !Array.isArray(
                    options.columns
                ) ||
                options.columns.length !==
                settings
                .aoColumns
                .length
            ) {
                options.columns =
                    settings
                    .aoColumns
                    .map(column => {
                    const definition = {
                        data:
                        column.mData,

                        orderable:
                        column
                        .bSortable,

                        searchable:
                        column
                        .bSearchable !==
                        false
                    };

                    if (
                        column.sName
                    ) {
                        definition.name =
                            column.sName;
                    }

                    if (
                        column.mRender
                    ) {
                        definition.render =
                            column.mRender;
                    }

                    return definition;
                });
            }

            enhanceDropdownRenderers(
                options,
                headers
            );

            configureRowCallbacks(
                options
            );

            delete options.ajax;
            delete options.sAjaxSource;

            options.serverSide =
                false;

            options.processing =
                false;

            options.stateSave =
                false;

            options.searching =
                true;

            options.data =
                allRows;

            options.deferRender =
                true;

            options.rowId =
                'DT_RowId';

            options.pageLength =
                PAGE_SIZE;

            options.order =
                  sendTimeColumn >= 0
                  ? [[sendTimeColumn, 'asc']]
                  : currentOrder;

            options.lengthMenu = [
                [
                    50,
                    100,
                    200,
                    -1
                ],
                [
                    50,
                    100,
                    200,
                    'Alle'
                ]
            ];

            const nativeHeaderControls =
                  preserveNativeHeaderControls(
                      tableElement
                  );

            originalTable.destroy();

            $table
                .find('tbody')
                .empty();

            LOCAL_TABLE =
                  $table.DataTable(
                options
            );

            restoreNativeHeaderControls(
                tableElement,
                nativeHeaderControls
            );

            installLiveActionBridge();

            /*
             * DataTables kann den Wrapper neu aufgebaut haben.
             */
            ensureToolbar(
                tableElement
            );

            /*
             * Edit muss weiterhin auf die aktuelle
             * lokale DataTable zugreifen.
             */
            patchOriginalEditFunction();

            applyIdsToCurrentRows();

            LOCAL_TABLE
                .off(
                'draw.dt.tmAttackFilter'
            )
                .on(
                'draw.dt.tmAttackFilter',
                () => {
                    ensureToolbar(
                        tableElement
                    );

                    applyIdsToCurrentRows();

                    updateToolbarCounts();
                }
            );

            LOCAL_TABLE
                .off(
                'select.dt.tmAttackFilter ' +
                'deselect.dt.tmAttackFilter'
            )
                .on(
                'select.dt.tmAttackFilter ' +
                'deselect.dt.tmAttackFilter',
                updateToolbarCounts
            );

            addColumnFilters(
                LOCAL_TABLE,
                tableElement
            );

            tableElement
                .dataset
                .tmGlobalFilter =
                'ready';

            updateToolbarCounts();

        } catch (error) {
            tableElement
                .dataset
                .tmGlobalFilter =
                'error';

            setToolbarError(
                `Fehler: ${error.message}`
            );
        }
    }

})();
