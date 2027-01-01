// ==UserScript==
// @name         DSU: Kuttimate
// @version      1.2.0
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/DSU_Kuttimate.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/DSU_Kuttimate.user.js
// @match        https://ds-ultimate.de/tools/attackPlanner/*
// @description  Highlight and select attack planner rows for configured tribes.
// @author       Knueppel-Kutte
// @grant        GM_xmlhttpRequest
// @connect      api.tw-connect.com
// @run-at       document-end
// ==/UserScript==


const SETTINGS_STORAGE_KEY = "dsk-kuttimate-settings-v1"
const DEFAULT_SETTINGS = { de200: [123, 456, 789] }

function normalizeMovementType(value) {
    return String(value || '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/\u00e4|\u00e0/g, 'a')
        .replace(/\u00f6/g, 'o')
        .replace(/\u00fc/g, 'u')
        .replace(/\u00df/g, 'ss')
        .replace(/[äà]/g, 'a')
        .replace(/ö/g, 'o')
        .replace(/ü/g, 'u')
        .replace(/ß/g, 'ss')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .replace(/\s+/g, ' ')
}

const ATTACK_MOVEMENT_TYPES = new Set([
    'blauer punkt', 'blue dot',
    'roter punkt', 'red dot',
    'attack', 'angriff', 'angreifen', 'offensive', 'offensiv',
    'conquest', 'eroberung',
    'wallbreaker', 'mauerbrecher', 'wallbrecher',
    'fake'
])

const SUPPORT_MOVEMENT_TYPES = new Set([
    'support', 'unterstutzung',
    'fast support', 'schnelle unterstutzung',
    'stand support', 'standing support', 'stand unterstutzung', 'dauerunterstutzung',
    'long term support lts', 'langzeitunterstutzung lts', 'langzeit unterstutzung lts',
    'fake support', 'fake unterstutzung'
])

function getMovementType(content) {
    return normalizeMovementType(content)
}

function isAttackMovement(content) {
    const type = getMovementType(content)
    return ATTACK_MOVEMENT_TYPES.has(type) && !type.includes('support') && !type.includes('unterstutzung')
}

function isSupportMovement(content) {
    return SUPPORT_MOVEMENT_TYPES.has(getMovementType(content))
}

const baseUrl = "https://api.tw-connect.com"
let ignoredPlayers = {}
let ignoredLeastOneRow = false
let includeSupports = false
let settings = loadSettings()
let currentWorldKey = getCurrentWorldKey()
let ignoredTribeIDs = settings[currentWorldKey] || []

function getCurrentWorldKey() {
    const worldKey = document.getElementById("ap")?.dataset.world || ""
    return /^de\d+$/.test(worldKey) ? worldKey : ""
}

function loadSettings() {
    try {
        const stored = localStorage.getItem(SETTINGS_STORAGE_KEY)
        if (stored) {
            const parsed = JSON.parse(stored)
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed
        }
    } catch (error) {
        console.error("Could not read Kuttimate settings:", error)
    }

    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(DEFAULT_SETTINGS))
    return JSON.parse(JSON.stringify(DEFAULT_SETTINGS))
}

function saveSettings(nextSettings) {
    settings = nextSettings
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings))
}

function getIgnoredTribeIDs(worldKey = currentWorldKey) {
    return Array.isArray(settings[worldKey]) ? settings[worldKey] : []
}

function getWorldStatusText(worldKey = currentWorldKey) {
    return worldKey && Array.isArray(settings[worldKey])
        ? `Welt ${worldKey} angewendet`
        : `Keine Zuordnung für ${worldKey || "diesen Plan"}`
}

function updateWorldStatus() {
    const status = document.getElementById("dsk-kuttimate-world-status")
    if (status) status.textContent = getWorldStatusText()
}

async function updateIgnoredPlayers() {
    try {
        ignoredTribeIDs = getIgnoredTribeIDs()
        ignoredPlayers = {}
        if (!currentWorldKey || ignoredTribeIDs.length === 0) {
            manuallyCheckRows(document.getElementById("ap-table") || document.getElementById("data1"))
            return
        }

        const url = `${baseUrl}/player/${currentWorldKey}`
        const rawData = await new Promise((resolve, reject) => {
            if (typeof GM_xmlhttpRequest === "function") {
                GM_xmlhttpRequest({
                    method: "GET",
                    url,
                    onload: response => {
                        if (response.status >= 200 && response.status < 300) resolve(response.responseText)
                        else reject(new Error(`Player API returned HTTP ${response.status}`))
                    },
                    onerror: reject,
                    ontimeout: () => reject(new Error("Player API request timed out")),
                })
                return
            }

            fetch(url)
                .then(response => {
                    if (!response.ok) throw new Error(`Player API returned HTTP ${response.status}`)
                    return response.text()
                })
                .then(resolve, reject)
        })
        const data = JSON.parse(rawData)

        ignoredPlayers = {}
        for (const [playerID, playerData] of Object.entries(data)) {
            if (ignoredTribeIDs.includes(Number(playerData.tribe_id))) {
                ignoredPlayers[playerID] = playerData
            }
        }

        localStorage.setItem(`dsk-ignored-${currentWorldKey}`, JSON.stringify(ignoredPlayers))
        console.log(`Updated ignored players list with ${Object.keys(ignoredPlayers).length} players.`)
    } catch (error) {
        console.error("Error fetching player data:", error)
    }
}

function markIgnoredRows(rows) {
    let _ignoredLeastOneRow = false

    rows.forEach(row => {
        const ignored = isRowIgnored(row)
        row.classList.toggle("dsk-kuttimate-ignored", ignored)
        if (ignored) {
            _ignoredLeastOneRow = true
        }
    })

    ignoredLeastOneRow = _ignoredLeastOneRow
    const button = document.getElementById("selectIgnoredButton")

    // The attack filter can rebuild the table before the Kuttimate controls
    // have been mounted.  Coloring rows must never abort the rest of the UI.
    if (!button) {
        return
    }

    button.disabled = !ignoredLeastOneRow
}

function isRowIgnored(row) {
    const typeLabel = row.querySelector(".ap-c-type .tag")?.textContent.trim()
        || row.querySelector(".ap-c-type")?.textContent.trim()
        || [...row.querySelectorAll("img[data-content]")].map(img => img.dataset.content).join(" ")
    const isRelevantMovement = includeSupports
        ? isAttackMovement(typeLabel) || isSupportMovement(typeLabel)
        : isAttackMovement(typeLabel)
    if (!isRelevantMovement) return false

    const playerLinks = row.querySelectorAll('a[href*="/player/"]')

    if (playerLinks.length < 2) return false

    const defenderLink = playerLinks[1]
    const playerID = Number(defenderLink.pathname.match(/\/player\/(\d+)/)?.[1])

    return Number.isFinite(playerID) && ignoredPlayers[playerID] !== undefined
}

function manuallyCheckRows(body) {
    if (!body) {
        return
    }

    const rows = body.querySelectorAll("tbody tr")

    markIgnoredRows(rows)
}

async function main() {
    if (window.__dskuttimateRunning) {
        return
    }
    window.__dskuttimateRunning = true

    console.log("DS-Kuttimate script loaded.")
    currentWorldKey = getCurrentWorldKey()
    ignoredTribeIDs = getIgnoredTribeIDs()
    const storedIncludeSupports = localStorage.getItem('ds-kuttimate-include-supports')
    includeSupports = storedIncludeSupports === "true"

    const getAttackTable = () => document.getElementById("ap-table") || document.getElementById("data1")
    if (!getAttackTable()) {
        window.__dskuttimateRunning = false
        return
    }

    let updateButton

    function ensureKuttimateStyles() {
        const rules = [
            [".dsk-kuttimate-ignored > td", "background-color: rgba(244, 0, 0, 0.25) !important;"],
            [".dsk-kuttimate-support-option", "display: inline-flex !important; align-items: center; gap: 5px;"],
            ["#dsk-kuttimate-controls .dsk-kuttimate-support-option > label", "display: inline !important; margin: 0 !important;"],
            ["#dsk-kuttimate-controls .dsk-kuttimate-support-option > input", "align-self: center !important; flex: 0 0 auto !important; height: auto !important;"],
            ["#dsk-kuttimate-settings-wrap", "position: relative;"],
            ["#dsk-kuttimate-settings-button", "display: inline-flex; align-items: center; justify-content: center; padding: 0.35rem;"],
            ["#dsk-kuttimate-settings-button svg", "width: 1.25rem; height: 1.25rem; vertical-align: middle; fill: currentColor;"],
            ["#dsk-kuttimate-world-status", "white-space: nowrap;"],
            ["#dsk-kuttimate-settings-menu", "position: absolute; top: calc(100% + 0.5rem); left: 0; z-index: 1000; width: min(30rem, calc(100vw - 2rem)); max-height: 70vh; overflow: auto; padding: 1rem; border: 1px solid var(--border, #888); border-radius: 0.5rem; background: var(--surface, #fff); color: var(--text, #222); box-shadow: 0 0.5rem 1.5rem #0004;"],
            ["#dsk-kuttimate-settings-menu[hidden]", "display: none !important;"],
            [".dsk-kuttimate-settings-title", "display: block; margin: 0 0 0.75rem; font-weight: 700;"],
            [".dsk-kuttimate-settings-heading", "display: flex; flex-direction: column; align-items: flex-start; gap: 0.25rem; margin-bottom: 0.75rem;"],
            [".dsk-kuttimate-settings-heading .dsk-kuttimate-settings-title", "margin: 0;"],
            [".dsk-kuttimate-settings-feedback", "min-height: 1em; text-align: left; font-size: 0.9em;"],
            [".dsk-kuttimate-settings-header", "display: grid; grid-template-columns: minmax(7rem, 0.8fr) minmax(10rem, 1.2fr) auto; gap: 0.5rem; margin-bottom: 0.35rem; font-size: 0.85em; font-weight: 700;"],
            [".dsk-kuttimate-settings-row", "display: grid; grid-template-columns: minmax(7rem, 0.8fr) minmax(10rem, 1.2fr) auto; align-items: center; gap: 0.5rem; margin-bottom: 0.5rem;"],
            [".dsk-kuttimate-settings-row input", "min-width: 0; width: 100%;"],
            [".dsk-kuttimate-settings-actions", "display: flex; flex-wrap: wrap; gap: 0.5rem; margin-top: 0.75rem;"],
        ]
        const stylesheets = [...document.styleSheets]
            .filter(sheet => sheet.href && new URL(sheet.href, location.href).origin === location.origin)

        for (const [selector, declarations] of rules) {
            let installed = false
            for (const sheet of stylesheets) {
                try {
                    if ([...sheet.cssRules].some(rule => rule.selectorText === selector)) {
                        installed = true
                        break
                    }
                } catch {}
            }
            if (installed) continue

            for (const sheet of stylesheets) {
                try {
                    sheet.insertRule(`${selector} { ${declarations} }`, sheet.cssRules.length)
                    installed = true
                    break
                } catch {}
            }
            if (!installed) {
                console.warn(`DS-Kuttimate could not install style: ${selector}`)
            }
        }
    }

    function renderSettingsRows(rowsElement) {
        rowsElement.replaceChildren()
        for (const [worldKey, tribeIDs] of Object.entries(settings).sort(([a], [b]) => a.localeCompare(b))) {
            addSettingsRow(rowsElement, worldKey, tribeIDs.join(", "))
        }
    }

    function addSettingsRow(rowsElement, worldKey = "", tribeIDs = "") {
        const row = document.createElement("div")
        row.className = "dsk-kuttimate-settings-row"

        const worldInput = document.createElement("input")
        worldInput.type = "text"
        worldInput.value = worldKey
        worldInput.placeholder = "de258"
        worldInput.setAttribute("aria-label", "Welt, zum Beispiel de258")
        worldInput.autocomplete = "off"
        worldInput.spellcheck = false

        const tribeInput = document.createElement("input")
        tribeInput.type = "text"
        tribeInput.value = tribeIDs
        tribeInput.placeholder = "244, 270, 271"
        tribeInput.setAttribute("aria-label", "Ignored Tribe IDs, kommagetrennt")
        tribeInput.autocomplete = "off"
        tribeInput.spellcheck = false

        const deleteButton = document.createElement("button")
        deleteButton.type = "button"
        deleteButton.textContent = "L\u00f6schen"
        deleteButton.className = "btn btn-sm btn-secondary"
        deleteButton.addEventListener("click", () => row.remove())

        row.append(worldInput, tribeInput, deleteButton)
        rowsElement.append(row)
    }

    function createSettingsMenu() {
        const wrap = document.createElement("div")
        wrap.id = "dsk-kuttimate-settings-wrap"

        const button = document.createElement("button")
        button.id = "dsk-kuttimate-settings-button"
        button.type = "button"
        button.className = "btn btn-sm btn-secondary"
        button.setAttribute("aria-label", "Kuttimate Einstellungen")
        button.setAttribute("aria-expanded", "false")
        button.title = "Kuttimate Einstellungen"
        button.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" class="icon" viewBox="0 0 1024 1024" aria-hidden="true"><path d="M827 449.6a66.34 66.34 0 0 0 13-68.84 449.6 449.6 0 0 0-46.75-84.39 63.15 63.15 0 0 0-51.06-24.84 66 66 0 0 0-13.82 1.47 93.71 93.71 0 0 1-20.37 2.23 95.39 95.39 0 0 1-47.17-12.67A91.47 91.47 0 0 1 618 209.37a66.17 66.17 0 0 0-53.19-45.44 403.62 403.62 0 0 0-48.52-2.93 382.6 382.6 0 0 0-47.49 2.93 66.2 66.2 0 0 0-53.2 45.44A94.15 94.15 0 0 1 305.23 273 67.59 67.59 0 0 0 239 296.43a332.35 332.35 0 0 0-48 83.09 66.36 66.36 0 0 0 13 68.85 95.34 95.34 0 0 1 0 127.27 66.38 66.38 0 0 0-13 68.85 356 356 0 0 0 48 83.09 65.36 65.36 0 0 0 51.16 24.85 66.57 66.57 0 0 0 13.78-1.43 96.57 96.57 0 0 1 20.48-2.21 93.22 93.22 0 0 1 89.89 65.86 66.24 66.24 0 0 0 53.19 45.45 303.34 303.34 0 0 0 48 3.9c15.71 0 32.35-1.25 47.94-2.66a66.25 66.25 0 0 0 53.2-45.46 94.21 94.21 0 0 1 110.37-63.66 60.62 60.62 0 0 0 13.3 1.45A66.73 66.73 0 0 0 792 728.82a329.57 329.57 0 0 0 48-83.1 66.38 66.38 0 0 0-13-68.84 95.35 95.35 0 0 1 0-127.28z"></path><path d="M515.5 512.5m-120.84 0a120.84 120.84 0 1 0 241.68 0 120.84 120.84 0 1 0-241.68 0Z" fill="#FFFFFF"></path></svg>'

        const menu = document.createElement("div")
        menu.id = "dsk-kuttimate-settings-menu"
        menu.hidden = true
        menu.setAttribute("role", "dialog")
        menu.setAttribute("aria-label", "Kuttimate Einstellungen")

        const heading = document.createElement("div")
        heading.className = "dsk-kuttimate-settings-heading"

        const title = document.createElement("strong")
        title.className = "dsk-kuttimate-settings-title"
        title.textContent = "Welt- und Stammeszuordnung"

        const feedback = document.createElement("span")
        feedback.id = "dsk-kuttimate-settings-feedback"
        feedback.className = "dsk-kuttimate-settings-feedback"
        feedback.setAttribute("aria-live", "polite")
        feedback.textContent = "Bereit"
        heading.append(title, feedback)
        let feedbackTimer
        const showFeedback = message => {
            clearTimeout(feedbackTimer)
            feedback.textContent = message
            feedbackTimer = setTimeout(() => {
                feedback.textContent = "Bereit"
            }, 3000)
        }

        const rows = document.createElement("div")
        rows.id = "dsk-kuttimate-settings-rows"
        const header = document.createElement("div")
        header.className = "dsk-kuttimate-settings-header"
        const keyHeading = document.createElement("span")
        keyHeading.textContent = "Key: world"
        const valueHeading = document.createElement("span")
        valueHeading.textContent = "Value: ignoredTribeIDs"
        header.append(keyHeading, valueHeading, document.createElement("span"))
        renderSettingsRows(rows)

        const actions = document.createElement("div")
        actions.className = "dsk-kuttimate-settings-actions"

        const addButton = document.createElement("button")
        addButton.type = "button"
        addButton.className = "btn btn-sm btn-secondary"
        addButton.textContent = "Paar hinzuf\u00fcgen"
        addButton.addEventListener("click", () => addSettingsRow(rows))

        const saveButton = document.createElement("button")
        saveButton.type = "button"
        saveButton.className = "btn btn-sm btn-primary"
        saveButton.textContent = "Speichern"

        saveButton.addEventListener("click", async () => {
            clearTimeout(feedbackTimer)
            const nextSettings = {}
            for (const row of rows.querySelectorAll(".dsk-kuttimate-settings-row")) {
                const [worldInput, tribeInput] = row.querySelectorAll("input")
                const worldKey = worldInput.value.trim().toLowerCase()
                const rawIDs = tribeInput.value.trim()
                if (!worldKey && !rawIDs) continue
                if (!/^de\d+$/.test(worldKey)) {
                    showFeedback("Key (Welt) im Format de200 angeben")
                    worldInput.focus()
                    return
                }
                if (Object.hasOwn(nextSettings, worldKey)) {
                    showFeedback(`${worldKey} schon vergeben`)
                    worldInput.focus()
                    return
                }

                const parts = rawIDs ? rawIDs.split(",").map(value => value.trim()) : []
                if (parts.some(value => !/^\d+$/.test(value) || Number(value) <= 0)) {
                    showFeedback("Mind 1 Stamm-ID ungültuig")
                    tribeInput.focus()
                    return
                }
                nextSettings[worldKey] = [...new Set(parts.map(Number))]
            }

            saveSettings(nextSettings)
            currentWorldKey = getCurrentWorldKey()
            ignoredTribeIDs = getIgnoredTribeIDs()
            updateWorldStatus()
            showFeedback("Gespeichert.")
            updateButton.disabled = true
            updateButton.textContent = "Updating..."
            await updateIgnoredPlayers()
            updateButton.disabled = false
            updateButton.textContent = "Refresh Ignore List"
            manuallyCheckRows(getAttackTable())
        })

        actions.append(addButton, saveButton)
        menu.append(heading, header, rows, actions)
        button.addEventListener("click", () => {
            menu.hidden = !menu.hidden
            button.setAttribute("aria-expanded", String(!menu.hidden))
            if (!menu.hidden) renderSettingsRows(rows)
        })
        document.addEventListener("pointerdown", event => {
            if (!menu.hidden && !menu.contains(event.target) && !button.contains(event.target)) {
                menu.hidden = true
                button.setAttribute("aria-expanded", "false")
            }
        })
        wrap.append(button, menu)
        return wrap
    }

    function ensureKuttimateUi() {
        const currentTable = getAttackTable()
        const filterForm = document.getElementById("ap-filter")

        if (!currentTable || !filterForm?.parentElement) {
            return false
        }

        ensureKuttimateStyles()

        let scriptDiv = document.getElementById("dsk-kuttimate-controls")
        if (!scriptDiv || scriptDiv.dataset.kuttimateVersion !== "1.2.0") {
            scriptDiv?.remove()
            scriptDiv = document.createElement("div")
            scriptDiv.id = "dsk-kuttimate-controls"
            // Reuse DSU's own bulk-row layout and spacing (same as the filter
            // and timezone rows) so the controls sit cleanly on their own row.
            scriptDiv.className = "bulk"
            scriptDiv.dataset.kuttimateVersion = "1.2.0"
            scriptDiv.setAttribute("role", "group")
            scriptDiv.setAttribute("aria-label", "Kuttimate")

            const scriptIcon = document.createElement("strong")
            scriptIcon.className = "dsk-kuttimate-mark"
            scriptIcon.textContent = "KM"

            const selectIgnoredButton = document.createElement("button")
            selectIgnoredButton.id = "selectIgnoredButton"
            selectIgnoredButton.textContent = "Select Ignored"
            selectIgnoredButton.classList.add("btn", "btn-sm", "btn-secondary")
            selectIgnoredButton.onclick = () => {
                const table = getAttackTable()
                table?.querySelectorAll("tbody tr").forEach(row => {
                    if (isRowIgnored(row)) {
                        const selection = row.querySelector('input[type="checkbox"][data-sel], td.select-checkbox')
                        selection?.click()
                    }
                })
            }

            updateButton = document.createElement("button")
            updateButton.id = "dsk-refresh-ignore-list"
            updateButton.textContent = "Refresh Ignore List"
            updateButton.classList.add("btn", "btn-sm", "btn-primary")
            updateButton.onclick = async () => {
                updateButton.disabled = true
                updateButton.textContent = "Updating..."
                await updateIgnoredPlayers()
                updateButton.disabled = false
                updateButton.textContent = "Refresh Ignore List"
                manuallyCheckRows(getAttackTable())
            }

            const includeSupportCheckbox = document.createElement("input")
            includeSupportCheckbox.checked = includeSupports
            includeSupportCheckbox.type = "checkbox"
            includeSupportCheckbox.id = "includeSupportCheckbox"
            includeSupportCheckbox.onchange = () => {
                includeSupports = includeSupportCheckbox.checked
                localStorage.setItem('ds-kuttimate-include-supports', includeSupports.toString())
                manuallyCheckRows(getAttackTable())
            }

            const includeSupportLabel = document.createElement("label")
            includeSupportLabel.htmlFor = "includeSupportCheckbox"
            includeSupportLabel.textContent = "Include Supports"

            const includeSupportContainer = document.createElement("span")
            includeSupportContainer.className = "dsk-kuttimate-support-option"
            includeSupportContainer.append(includeSupportCheckbox, includeSupportLabel)
            const settingsMenu = createSettingsMenu()
            const worldStatus = document.createElement("span")
            worldStatus.id = "dsk-kuttimate-world-status"
            worldStatus.textContent = getWorldStatusText()
            scriptDiv.append(
                settingsMenu,
                worldStatus,
                scriptIcon,
                document.createTextNode(" "),
                selectIgnoredButton,
                document.createTextNode(" "),
                updateButton,
                document.createTextNode(" "),
                includeSupportContainer,
            )
        }

        updateWorldStatus()
        if (scriptDiv.parentElement !== filterForm.parentElement || scriptDiv.nextElementSibling !== filterForm) {
            filterForm.parentElement.insertBefore(scriptDiv, filterForm)
        }

        manuallyCheckRows(currentTable)
        return true
    }

    ensureKuttimateUi()

    const rawPlayerIDs = currentWorldKey && localStorage.getItem(`dsk-ignored-${currentWorldKey}`)

    if (!rawPlayerIDs || ignoredTribeIDs.length === 0) {
        console.log("No player IDs found in local storage, fetching from API.")
        await updateIgnoredPlayers()
    } else {
        try {
            ignoredPlayers = JSON.parse(rawPlayerIDs) || {}
        } catch (error) {
            console.error("Could not read the cached ignored player list:", error)
            ignoredPlayers = {}
        }
    }

    console.log(`Received ${Object.keys(ignoredPlayers).length} ignored playerIDs for ${currentWorldKey || "unknown world"}.`)

    ensureKuttimateUi()

    let refreshTimer
    const observer = new MutationObserver(() => {
        clearTimeout(refreshTimer)
        refreshTimer = setTimeout(() => {
            const nextWorldKey = getCurrentWorldKey()
            if (nextWorldKey !== currentWorldKey) {
                currentWorldKey = nextWorldKey
                ignoredTribeIDs = getIgnoredTribeIDs()
                ignoredPlayers = {}
                updateWorldStatus()
                void updateIgnoredPlayers().then(() => manuallyCheckRows(getAttackTable()))
            }
            ensureKuttimateUi()
        }, 0)
    })

    observer.observe(document.body, {
        childList: true,
        subtree: true,
    })
}

const plannerReady = () => location.pathname.includes("/tools/attackPlanner/")
    && (document.getElementById("ap-table") || document.getElementById("data1"))
    && document.getElementById("ap-filter")

if (plannerReady()) {
    void main()
} else {
    const startupObserver = new MutationObserver(() => {
        if (plannerReady()) {
            startupObserver.disconnect()
            void main()
        }
    })
    startupObserver.observe(document.body, { childList: true, subtree: true })
}
