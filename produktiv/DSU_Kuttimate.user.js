// ==UserScript==
// @name         DSU: Kuttimate
// @version      1.0.4
// @downloadURL  https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/DSU_Kuttimate.user.js
// @updateURL    https://github.com/Strichmaennchen/ds_skripts/raw/refs/heads/main/produktiv/DSU_Kuttimate.user.js
// @match        https://ds-ultimate.de/tools/attackPlanner/*
// @description  A userscript to enhance the DS Ultimate attack planner with features like ignoring certain tribes, custom pagination, and sound notifications.
// @author       Knueppel-Kutte
// @grant        none
// @run-at       document-end
// ==/UserScript==


const config = {
    world: 258,
    ignoredTribeIDs: [
        244, // GODS
        270, // GODSS
        271, // UDL
    ],
    paginationOptions: [
        200, // that's the maximum DS Ultimate allows
    ],
    customSounds: [
        {
            name: "Forza",
            url: "https://cdn.jsdelivr.net/gh/aschenkuttel/ds-kuttimate/sounds/forza.mp3"
        },
        {
            name: "Garmin",
            url: "https://cdn.jsdelivr.net/gh/aschenkuttel/ds-kuttimate/sounds/garmin.mp3"
        },
        {
            name: "Merkel",
            url: "https://cdn.jsdelivr.net/gh/aschenkuttel/ds-kuttimate/sounds/merkel.mp3"
        }
    ]
}

function normalizeMovementType(value) {
    return String(value || '')
        .normalize('NFKC')
        .toLowerCase()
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

async function updateIgnoredPlayers() {
    try {
        const response = await fetch(`${baseUrl}/player/de${config.world}`)

        if (!response.ok) {
            return
        }

        const rawData = await response.text()
        const data = JSON.parse(rawData)

        ignoredPlayers = {}
        for (const [playerID, playerData] of Object.entries(data)) {
            if (config.ignoredTribeIDs.includes(playerData.tribe_id)) {
                ignoredPlayers[playerID] = playerData
            }
        }

        localStorage.setItem(`dsk-ignored-${config.world}`, JSON.stringify(ignoredPlayers))
        console.log(`Updated ignored players list with ${Object.keys(ignoredPlayers).length} players.`)
    } catch (error) {
        console.error("Error fetching player data:", error)
    }
}

function markIgnoredRows(rows) {
    let _ignoredLeastOneRow = false

    rows.forEach(row => {
        if (isRowIgnored(row)) {
            row.style.backgroundColor = "rgba(244, 0, 0, 0.25)" // light red
            _ignoredLeastOneRow = true
        } else {
            row.style.backgroundColor = ""
        }
    })

    ignoredLeastOneRow = _ignoredLeastOneRow
    const button = document.getElementById("selectIgnoredButton")

    // The attack filter can rebuild the table before the Kuttimate controls
    // have been mounted.  Coloring rows must never abort the rest of the UI.
    if (!button) {
        return
    }

    if (!ignoredLeastOneRow) {
        button.classList.add("disabled")
        button.style.pointerEvents = "none"
    } else {
        button.classList.remove("disabled")
        button.style.pointerEvents = "auto"
    }
}

function isRowIgnored(row) {
    if (
        ![...row.querySelectorAll('img[data-content]')]
        .some(img => includeSupports
            ? isAttackMovement(img.dataset.content) || isSupportMovement(img.dataset.content)
            : isAttackMovement(img.dataset.content))
    ) {
        return
    }

    const playerLinks = row.querySelectorAll("a[href*='/player/']")

    if (playerLinks.length !== 2) {
        return
    }

    const defenderLink = playerLinks[1]
    const playerID = parseInt(defenderLink.href.split("/").pop())

    return ignoredPlayers[playerID] !== undefined
}

function manuallyCheckRows(body) {
    if (!body) {
        return
    }

    const rows = body.querySelectorAll("tr")

    if (rows.length > 0) {
        markIgnoredRows(rows)
    }
}

async function main() {
    if (window.__dskuttimateRunning) {
        return
    }
    window.__dskuttimateRunning = true

    console.log("DS-Kuttimate script loaded.")
    const storedIncludeSupports = localStorage.getItem('ds-kuttimate-include-supports')
    includeSupports = storedIncludeSupports === "true"

    const attackTable = document.getElementById("data1")
    if (!attackTable) {
        window.__dskuttimateRunning = false
        return
    }

    const paginationOptions = config.paginationOptions
    const audioTypeSelection = document.getElementById("audioTypeSelection")
    let updateButton

    function ensureKuttimateUi() {
        const currentTable = document.getElementById("data1")
        const currentWrapper = document.getElementById("data1_wrapper")
        const header = currentWrapper && currentWrapper.firstElementChild

        if (!currentTable || !currentWrapper || !header) {
            return false
        }

        const lengthSelector = document.getElementById("dt-length-0")
        if (lengthSelector) {
            for (const option of paginationOptions) {
                if (![...lengthSelector.options].some(item => item.value === option.toString())) {
                    const optionElement = document.createElement("option")
                    optionElement.value = option.toString()
                    optionElement.textContent = option.toString()
                    lengthSelector.appendChild(optionElement)
                }
            }
        }

        if (audioTypeSelection) {
            for (const sound of config.customSounds) {
                if (![...audioTypeSelection.options].some(item => item.value === sound.url)) {
                    const optionElement = document.createElement("option")
                    optionElement.value = sound.url
                    optionElement.textContent = sound.name
                    audioTypeSelection.appendChild(optionElement)
                }
            }
        }

        let scriptDiv = document.getElementById("dsk-kuttimate-controls")
        if (!scriptDiv) {
            scriptDiv = document.createElement("span")
            scriptDiv.id = "dsk-kuttimate-controls"
            scriptDiv.style.display = "flex"
            scriptDiv.style.alignItems = "center"
            scriptDiv.style.height = "fit-content"
            scriptDiv.style.gap = "8px"

            const scriptIcon = document.createElement("div")
            scriptIcon.textContent = "KM"
            scriptIcon.style = "width: 28.9px; height: 28.9px; background-color: rgba(0, 0, 0, 0.75); color: white; border-radius: 3px; display: flex; align-items: center; justify-content: center; font-weight: bold; font-size: 12px;"

            const selectIgnoredButton = document.createElement("button")
            selectIgnoredButton.id = "selectIgnoredButton"
            selectIgnoredButton.textContent = "Select Ignored"
            selectIgnoredButton.classList.add("btn", "btn-sm", "btn-secondary")
            selectIgnoredButton.style.height = "28.9px"
            selectIgnoredButton.onclick = () => {
                const table = document.getElementById("data1")
                table?.querySelectorAll("tbody tr").forEach(row => {
                    if (isRowIgnored(row)) {
                        row.querySelector("td.select-checkbox")?.click()
                    }
                })
            }

            updateButton = document.createElement("button")
            updateButton.id = "dsk-refresh-ignore-list"
            updateButton.textContent = "Refresh Ignore List"
            updateButton.classList.add("btn", "btn-sm", "btn-primary")
            updateButton.style.height = "28.9px"
            updateButton.onclick = async () => {
                updateButton.disabled = true
                updateButton.textContent = "Updating..."
                await updateIgnoredPlayers()
                updateButton.disabled = false
                updateButton.textContent = "Refresh Ignore List"
                manuallyCheckRows(document.getElementById("data1"))
            }

            const includeSupportCheckbox = document.createElement("input")
            includeSupportCheckbox.checked = includeSupports
            includeSupportCheckbox.type = "checkbox"
            includeSupportCheckbox.id = "includeSupportCheckbox"
            includeSupportCheckbox.onchange = () => {
                includeSupports = includeSupportCheckbox.checked
                localStorage.setItem('ds-kuttimate-include-supports', includeSupports.toString())
                manuallyCheckRows(document.getElementById("data1"))
            }

            const includeSupportLabel = document.createElement("label")
            includeSupportLabel.htmlFor = "includeSupportCheckbox"
            includeSupportLabel.textContent = "Include Supports"
            includeSupportLabel.style.marginLeft = "5px"
            includeSupportLabel.style.marginBottom = "0px"

            const includeSupportContainer = document.createElement("div")
            includeSupportContainer.style.display = "flex"
            includeSupportContainer.style.alignItems = "center"
            includeSupportContainer.append(includeSupportCheckbox, includeSupportLabel)
            scriptDiv.append(scriptIcon, selectIgnoredButton, updateButton, includeSupportContainer)
        }

        if (scriptDiv.parentElement !== header) {
            header.insertBefore(scriptDiv, header.children[1] || null)
        }

        manuallyCheckRows(currentTable)
        return true
    }

    ensureKuttimateUi()

    const rawPlayerIDs = localStorage.getItem(`dsk-ignored-${config.world}`)

    if (!rawPlayerIDs) {
        console.log("No player IDs found in local storage, fetching from API.")
        await updateIgnoredPlayers()
    } else {
        ignoredPlayers = JSON.parse(rawPlayerIDs)
    }

    console.log(`Received ${Object.keys(ignoredPlayers).length} ignored playerIDs from ${config.ignoredTribeIDs.length} tribes.`)

    ensureKuttimateUi()

    let refreshTimer
    const observer = new MutationObserver(() => {
        clearTimeout(refreshTimer)
        refreshTimer = setTimeout(() => ensureKuttimateUi(), 0)
    })

    observer.observe(document.body, {
        childList: true,
        subtree: true,
    })
}

if (location.pathname.includes("/tools/attackPlanner/") && document.getElementById("data1")) {
    void main()
} else {
    const startupObserver = new MutationObserver(() => {
        if (location.pathname.includes("/tools/attackPlanner/") && document.getElementById("data1")) {
            startupObserver.disconnect()
            void main()
        }
    })
    startupObserver.observe(document.body, { childList: true, subtree: true })
}
