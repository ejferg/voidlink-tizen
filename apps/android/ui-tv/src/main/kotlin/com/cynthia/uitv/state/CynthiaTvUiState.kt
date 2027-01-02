package com.cynthia.uitv.state

import com.cynthia.core.api.RemoteApp
import com.cynthia.core.input.StickMouseCurve
import com.cynthia.core.model.HostProfile
import com.cynthia.core.model.StreamProfileType
import com.cynthia.core.model.VideoPacingMode
import com.cynthia.core.network.HostConnectionRoute
import com.cynthia.core.network.HostWatchdogStatus
import com.cynthia.core.network.VpnTransportState
import com.cynthia.core.security.CertRotationPrompt
import com.cynthia.core.webrtc.HostStreamPreferences
import com.cynthia.core.webrtc.StreamTelemetrySnapshot
import com.cynthia.uitv.theme.CynthiaIcon
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.hypot

enum class TvScreen {
    HUB,
    SETTINGS,
    STREAMING,
}

enum class StreamOverlay {
    NONE,
    RADIAL_MENU,
    QUICK_DRAWER,
    PC_TOOLBOX,
}

enum class AddHostMode {
    QR_PAIR,
    CREDENTIALS,
    TOKEN,
}

data class QrPairingSessionUi(
    val pin: String,
    val verificationUrl: String,
    val verificationUrlComplete: String,
    val hostName: String,
    val remainingSeconds: Int,
    val expired: Boolean = false,
    val locked: Boolean = false,
)

data class AddHostModalState(
    val visible: Boolean = false,
    val mode: AddHostMode = AddHostMode.QR_PAIR,
    val hostAddress: String = "",
    val displayName: String = "",
    val isScanningLan: Boolean = false,
    val isBusy: Boolean = false,
    val statusText: String = "",
    val errorText: String = "",
    val qrSession: QrPairingSessionUi? = null,
)

data class EditHostModalState(
    val visible: Boolean = false,
    val hostId: String = "",
    val displayName: String = "",
    val hostAddress: String = "",
    val macAddress: String = "",
    val vibepolloPort: Int = HostProfile.DEFAULT_VIBEPOLLO_PORT,
    val bridgePort: Int = HostProfile.DEFAULT_BRIDGE_PORT,
    val pinnedCertPreview: String = "",
    val isTesting: Boolean = false,
    val isBusy: Boolean = false,
    val statusText: String = "",
    val errorText: String = "",
)

data class SessionConflictState(
    val app: RemoteApp,
    val serverError: String,
)

data class LaunchingStreamState(
    val appTitle: String,
    val statusText: String,
)

data class HubToastNotice(
    val id: Long,
    val message: String,
    val isError: Boolean = false,
    val persistent: Boolean = false,
)

data class PartitionedAppLibrary(
    val utilities: List<HubAppUiItem>,
    val games: List<HubAppUiItem>,
) {
    val hasSyncedGames: Boolean
        get() = games.isNotEmpty()
}

/**
 * Pure classifier that separates system utilities & big-picture launchers (`Desktop`, `Playnite`,
 * `Steam Big Picture`, `Remote Monitor`, `Remote Input`, etc.) from synced game library entries
 * (Steam / Playnite / Lutris games) for the adaptive Home layout.
 */
object AppLibraryPartitioner {
    private val KNOWN_UTILITY_TITLES = setOf(
        "desktop",
        "windows desktop",
        "playnite",
        "playnite fullscreen",
        "steam big picture",
        "steam",
        "remote monitor",
        "remote input",
        "big picture",
        "vibepollo",
        "apollo",
        "sunshine",
        "moonlight",
        "virtual display",
    )

    private val UTILITY_PRIORITY = listOf(
        "desktop",
        "playnite",
        "steam big picture",
        "remote monitor",
        "remote input",
    )

    fun isExplicitSyncedGame(app: RemoteApp): Boolean {
        if (app.steamId.isNotBlank() || app.playniteId.isNotBlank() || app.lutrisId.isNotBlank()) {
            return true
        }
        if (app.libraryManaged) return true
        val cmdLower = app.cmd.trim().lowercase()
        return cmdLower.contains("steam://rungameid/") ||
            cmdLower.contains("playnite://") ||
            cmdLower.contains("lutris:rungame") ||
            cmdLower.contains("com.epicgames.launcher://")
    }

    fun isUtilityOrLauncher(app: RemoteApp): Boolean {
        if (app.remoteSession.isNotBlank()) return true
        if (isExplicitSyncedGame(app)) return false

        val titleLower = app.title.trim().lowercase()
        if (titleLower in KNOWN_UTILITY_TITLES) return true
        if (titleLower.contains("remote input") ||
            titleLower.contains("remote monitor") ||
            titleLower.contains("big picture")
        ) {
            return true
        }
        return app.detached.any { cmd ->
            val lower = cmd.lowercase()
            lower.contains("steam://open/bigpicture") || lower.contains("playnite")
        }
    }

    private fun utilityOrderRank(app: RemoteApp): Int {
        val rs = app.remoteSession.trim().lowercase()
        if (rs == "monitor") return 3
        if (rs == "input") return 4
        val titleLower = app.title.trim().lowercase()
        val exactIdx = UTILITY_PRIORITY.indexOf(titleLower)
        if (exactIdx >= 0) return exactIdx
        return when {
            titleLower.contains("desktop") -> 0
            titleLower.contains("playnite") -> 1
            titleLower.contains("big picture") || titleLower == "steam" -> 2
            titleLower.contains("remote monitor") -> 3
            titleLower.contains("remote input") -> 4
            else -> 10
        }
    }

    fun partition(apps: List<HubAppUiItem>): PartitionedAppLibrary {
        val utilities = mutableListOf<HubAppUiItem>()
        val games = mutableListOf<HubAppUiItem>()
        for (item in apps) {
            if (isUtilityOrLauncher(item.app)) {
                utilities.add(item)
            } else {
                games.add(item)
            }
        }
        val orderedUtilities = utilities
            .withIndex()
            .sortedWith(
                compareBy<IndexedValue<HubAppUiItem>> { utilityOrderRank(it.value.app) }
                    .thenBy { it.index }
            )
            .map { it.value }
        return PartitionedAppLibrary(
            utilities = orderedUtilities,
            games = games,
        )
    }
}

enum class SettingsCategory(val label: String, val icon: CynthiaIcon) {
    VIDEO("Video", CynthiaIcon.MONITOR),
    CONTROLLER("Controller", CynthiaIcon.GAMEPAD),
    AUDIO("Audio", CynthiaIcon.VOLUME),
    CONNECTION("Connection", CynthiaIcon.WIFI),
    ABOUT("About", CynthiaIcon.INFO),
}

data class HubHostUiItem(
    val profile: HostProfile,
    val route: HostConnectionRoute,
    val bridgeOnline: Boolean = false,
    val watchdogStatus: HostWatchdogStatus? = null,
)

data class HubAppUiItem(
    val app: RemoteApp,
    val coverUrl: String? = null,
) {
    /**
     * Uppercase capability or status tag matching `packages/client-ui/src/app.js` `.app-card-subtag`:
     * e.g., `INPUT` / `MONITOR` for `remote-session` / `virtual-display` apps, or `RESUME` when running.
     */
    val footerCapabilityTag: String?
        get() = resolveAppCapabilityTag(app)

    companion object {
        /**
         * Mirrors `packages/client-ui/src/app.js` (`app.remoteSession` only; never generic
         * `virtualDisplay`, which Vibepollo sets on standard apps like Playnite & Steam Big Picture).
         */
        fun resolveAppCapabilityTag(app: RemoteApp): String? {
            val rs = app.remoteSession.trim().lowercase()
            if (rs == "input") return "INPUT"
            if (rs == "monitor") return "MONITOR"
            if (rs.isNotEmpty()) return rs.uppercase()
            if (app.running) return "RESUME"
            return null
        }
    }
}

data class PcShortcutSpec(
    val id: String,
    val title: String,
    val badge: String,
    val icon: CynthiaIcon,
    val domCodes: List<String>,
    val danger: Boolean = false,
)

object PcShortcutCatalog {
    /** Exact 8 Windows shortcuts matching `packages/client-ui/src/cynthia-ui/pc-toolbox.js`. */
    val WINDOWS_SHORTCUTS: List<PcShortcutSpec> = listOf(
        PcShortcutSpec("win", "WIN", "META", CynthiaIcon.MONITOR, listOf("MetaLeft")),
        PcShortcutSpec("esc", "ESC", "ESC", CynthiaIcon.ARROW_LEFT, listOf("Escape")),
        PcShortcutSpec("f11", "F11", "FULL", CynthiaIcon.MAXIMIZE, listOf("F11")),
        PcShortcutSpec("taskmgr", "Task Manager", "CTRL+SHIFT+ESC", CynthiaIcon.ZAP, listOf("ControlLeft", "ShiftLeft", "Escape")),
        PcShortcutSpec("alt-f4", "Close Window", "ALT+F4", CynthiaIcon.CLOSE, listOf("AltLeft", "F4"), danger = true),
        PcShortcutSpec("win-d", "Switch Desktop", "WIN+D", CynthiaIcon.MONITOR, listOf("MetaLeft", "KeyD")),
        PcShortcutSpec("steam", "Steam Overlay", "SHIFT+TAB", CynthiaIcon.LAYERS, listOf("ShiftLeft", "Tab")),
        PcShortcutSpec("gamebar", "Xbox Game Bar", "WIN+G", CynthiaIcon.ZAP, listOf("MetaLeft", "KeyG")),
    )
}

/**
 * Exact angular bounds for a radial annular wedge with constant-width parallel divider channels.
 */
data class RadialWedgeAngles(
    val outerStartDeg: Float,
    val outerSweepDeg: Float,
    val innerStartDeg: Float,
    val innerSweepDeg: Float,
    val midDeg: Float,
)

object RadialMenuGeometry {
    const val STICK_DEADZONE: Float = 0.35f

    /**
     * Pure sector-angle mapper (0=Top, 1=Right, 2=Bottom, 3=Left for 4 sectors;
     * 0=Top, 1=Bottom for 2-wedge Disconnect/Quit sub-ring). Returns -1 within deadzone.
     */
    fun selectSectorFromVector(x: Float, y: Float, sectorCount: Int): Int {
        val mag = hypot(x.toDouble(), y.toDouble())
        if (mag < STICK_DEADZONE || sectorCount <= 0) return -1
        var deg = Math.toDegrees(atan2(y.toDouble(), x.toDouble())) + 90.0
        if (deg < 0.0) deg += 360.0
        val span = 360.0 / sectorCount
        val shifted = (deg + span / 2.0) % 360.0
        return (shifted / span).toInt() % sectorCount
    }

    /**
     * Computes symmetric inner and outer arc bounds for [sectorCount] (`4` or `2`) wedges so that
     * adjacent wedge edges form **parallel straight divider channels** of constant linear width
     * [gapPx] from [rInnerPx] to [rOuterPx]:
     *  - `thetaInner = asin((gapPx / 2f) / rInnerPx)`
     *  - `thetaOuter = asin((gapPx / 2f) / rOuterPx)`
     */
    fun computeParallelWedgeAngles(
        rInnerPx: Float,
        rOuterPx: Float,
        gapPx: Float,
        sectorCount: Int,
    ): List<RadialWedgeAngles> {
        val halfGap = (gapPx / 2f).coerceAtLeast(0f)
        val sinInner = if (rInnerPx > 0f) (halfGap / rInnerPx).coerceIn(0f, 0.99f) else 0f
        val sinOuter = if (rOuterPx > 0f) (halfGap / rOuterPx).coerceIn(0f, 0.99f) else 0f
        val thetaInnerDeg = Math.toDegrees(asin(sinInner.toDouble())).toFloat()
        val thetaOuterDeg = Math.toDegrees(asin(sinOuter.toDouble())).toFloat()

        val centersDeg = if (sectorCount == 2) listOf(-90f, 90f) else listOf(-90f, 0f, 90f, 180f)
        val halfSectorDeg = if (sectorCount == 2) 90f else 45f

        return centersDeg.map { mid ->
            val outerHalf = (halfSectorDeg - thetaOuterDeg).coerceAtLeast(1f)
            val innerHalf = (halfSectorDeg - thetaInnerDeg).coerceAtLeast(1f)
            RadialWedgeAngles(
                outerStartDeg = mid - outerHalf,
                outerSweepDeg = outerHalf * 2f,
                innerStartDeg = mid - innerHalf,
                innerSweepDeg = innerHalf * 2f,
                midDeg = mid,
            )
        }
    }
}

data class CynthiaTvUiState(
    val screen: TvScreen = TvScreen.HUB,
    val activeOverlay: StreamOverlay = StreamOverlay.NONE,
    val settingsCategory: SettingsCategory = SettingsCategory.VIDEO,
    val vpnState: VpnTransportState = VpnTransportState(),
    val hosts: List<HubHostUiItem> = emptyList(),
    val selectedHostId: String? = null,
    val apps: List<HubAppUiItem> = emptyList(),
    val activeAppTitle: String = "",
    val activeStreamRouteLabel: String = "Direct :47990 LAN",
    val preferences: HostStreamPreferences = HostStreamPreferences(hostId = "default"),
    val stickMouseEnabled: Boolean = false,
    val telemetryHudEnabled: Boolean = false,
    val telemetry: StreamTelemetrySnapshot = StreamTelemetrySnapshot(),
    val audioMuted: Boolean = false,
    val connectedControllerLabel: String = "Standard / Xbox",
    val stickDeadzonePct: Int = 5,
    val stickMouseSpeedLevel: Int = 15,
    val stickMouseCurve: StickMouseCurve = StickMouseCurve.BALANCED,
    val pendingCertRotation: CertRotationPrompt? = null,
    val addHostModal: AddHostModalState = AddHostModalState(),
    val hostMenuHostId: String? = null,
    val switchHostModalOpen: Boolean = false,
    val editHostModal: EditHostModalState = EditHostModalState(),
    val sessionConflict: SessionConflictState? = null,
    val launchingStream: LaunchingStreamState? = null,
    val statusMessage: String = "",
    val toastNotice: HubToastNotice? = null,
    val isRefreshingHost: Boolean = false,
    val isClosingHostApp: Boolean = false,
) {
    val isStreaming: Boolean
        get() = screen == TvScreen.STREAMING

    val selectedHost: HubHostUiItem?
        get() = hosts.firstOrNull { it.profile.id == selectedHostId } ?: hosts.firstOrNull()

    val hostMenuTarget: HubHostUiItem?
        get() = hostMenuHostId?.let { id -> hosts.firstOrNull { it.profile.id == id } }

    val hasRunningApp: Boolean
        get() = apps.any { it.app.running }

    val hasActiveHubModal: Boolean
        get() = hostMenuTarget != null ||
            switchHostModalOpen ||
            editHostModal.visible ||
            addHostModal.visible ||
            sessionConflict != null ||
            pendingCertRotation != null

    val resolvedControllerProfileLabel: String
        get() = connectedControllerLabel.trim().ifEmpty { "Standard / Xbox" }
}

data class CynthiaTvCallbacks(
    val onOpenSettings: () -> Unit = {},
    val onCloseSettings: () -> Unit = {},
    val onSelectSettingsCategory: (SettingsCategory) -> Unit = {},
    val onSelectHost: (String) -> Unit = {},
    val onDeleteHost: (String) -> Unit = {},
    val onOpenHostMenu: (String) -> Unit = {},
    val onCloseHostMenu: () -> Unit = {},
    val onOpenSwitchHost: () -> Unit = {},
    val onCloseSwitchHost: () -> Unit = {},
    val onOpenEditHost: (String) -> Unit = {},
    val onCloseEditHost: () -> Unit = {},
    val onUpdateEditHostName: (String) -> Unit = {},
    val onUpdateEditHostAddress: (String) -> Unit = {},
    val onUpdateEditHostMac: (String) -> Unit = {},
    val onTestEditHostConnection: () -> Unit = {},
    val onResetHostTofuCert: (String) -> Unit = {},
    val onRePairHost: (String) -> Unit = {},
    val onWakeHost: (String) -> Unit = {},
    val onSaveEditHost: () -> Unit = {},
    val onLaunchApp: (RemoteApp) -> Unit = {},
    val onQuitRunningHostAppFromHub: () -> Unit = {},
    val onRefreshHosts: () -> Unit = {},
    val onAddHost: () -> Unit = {},
    val onCloseAddHost: () -> Unit = {},
    val onSelectAddHostMode: (AddHostMode) -> Unit = {},
    val onUpdateAddHostAddress: (String) -> Unit = {},
    val onUpdateAddHostDisplayName: (String) -> Unit = {},
    val onScanLanForHost: () -> Unit = {},
    val onStartQrPairing: (hostAddress: String, displayName: String) -> Unit = { _, _ -> },
    val onSubmitDirectCredentials: (hostAddress: String, displayName: String, username: String, password: String) -> Unit = { _, _, _, _ -> },
    val onSubmitDirectToken: (hostAddress: String, displayName: String, token: String) -> Unit = { _, _, _ -> },
    val onForceLaunchConflict: () -> Unit = {},
    val onDismissConflict: () -> Unit = {},
    val onCancelLaunching: () -> Unit = {},
    val onUpdatePreferences: (HostStreamPreferences) -> Unit = {},
    val onUpdateDeadzonePct: (Int) -> Unit = {},
    val onUpdateStickMouseSpeed: (Int) -> Unit = {},
    val onUpdateStickMouseCurve: (StickMouseCurve) -> Unit = {},
    val onSelectOverlay: (StreamOverlay) -> Unit = {},
    val onToggleStickMouse: () -> Unit = {},
    val onToggleTelemetryHud: () -> Unit = {},
    val onToggleAudioMute: () -> Unit = {},
    val onRequestInstantIdr: () -> Unit = {},
    val onApplyReconnect: (bitrateKbps: Int, pacingMode: VideoPacingMode) -> Unit = { _, _ -> },
    val onSendPcShortcut: (PcShortcutSpec) -> Unit = {},
    val onDisconnectStream: () -> Unit = {},
    val onQuitHostApp: () -> Unit = {},
    val onApproveCertRotation: (CertRotationPrompt) -> Unit = {},
    val onRejectCertRotation: (String) -> Unit = {},
)

object BitrateStepCatalog {
    val GIGE_STEPS_KBPS: List<Int> = listOf(
        15_000, 25_000, 35_000, 45_000, 55_000, 65_000, 80_000, 100_000, 120_000, 150_000,
    )

    val WAN_STEPS_KBPS: List<Int> = listOf(
        25_000, 30_000, 35_000, 40_000, 45_000, 50_000, 55_000,
    )

    fun stepsFor(profileType: StreamProfileType): List<Int> = when (profileType) {
        StreamProfileType.LOCAL_GIGE -> GIGE_STEPS_KBPS
        StreamProfileType.REMOTE_TAILSCALE_WAN -> WAN_STEPS_KBPS
    }
}
