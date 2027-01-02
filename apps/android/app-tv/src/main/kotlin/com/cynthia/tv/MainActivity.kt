package com.cynthia.tv

import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.lifecycle.lifecycleScope
import com.cynthia.core.api.HostCapabilities
import com.cynthia.core.api.RemoteApp
import com.cynthia.core.api.VibepolloApiClient
import com.cynthia.core.api.VibepolloAuthException
import com.cynthia.core.api.VibepolloDisplayLockException
import com.cynthia.core.api.VibepolloSessionConflictException
import com.cynthia.core.input.AndroidInputDeviceRumbleSink
import com.cynthia.core.input.CompositeRumbleSink
import com.cynthia.core.input.NativeGamepadInputEngine
import com.cynthia.core.input.UsbHidRumbleBridge
import com.cynthia.core.model.HostProfile
import com.cynthia.core.model.JsonFileHostProfileStore
import com.cynthia.core.model.SavedHostRecord
import com.cynthia.core.model.VideoPacingMode
import com.cynthia.core.network.BridgePairingClient
import com.cynthia.core.network.HostOnboardingCoordinator
import com.cynthia.core.network.HostWatchdogStatus
import com.cynthia.core.network.LanBridgeScanner
import com.cynthia.core.network.OnboardingResult
import com.cynthia.core.network.PairPollResult
import com.cynthia.core.network.PairStartResult
import com.cynthia.core.network.RemoteHostWatchdog
import com.cynthia.core.network.TailscaleHostClassifier
import com.cynthia.core.network.WakeOnLanSender
import com.cynthia.core.security.CertFingerprint
import com.cynthia.core.security.JsonFileCertPinStore
import com.cynthia.core.security.TofuCertificateManager
import com.cynthia.core.webrtc.HardwareVideoSurfaceProvider
import com.cynthia.core.webrtc.HostStreamPreferences
import com.cynthia.core.webrtc.JsonFileHostStreamPreferencesStore
import com.cynthia.core.webrtc.SessionLifecycleState
import com.cynthia.core.webrtc.StreamProfileResolver
import com.cynthia.core.webrtc.WebRtcSessionEngine
import com.cynthia.uitv.hub.CynthiaTvAppShell
import com.cynthia.uitv.media.CynthiaCoverImageLoader
import com.cynthia.uitv.state.AddHostModalState
import com.cynthia.uitv.state.AddHostMode
import com.cynthia.uitv.state.CynthiaTvCallbacks
import com.cynthia.uitv.state.CynthiaTvUiState
import com.cynthia.uitv.state.EditHostModalState
import com.cynthia.uitv.state.HubAppUiItem
import com.cynthia.uitv.state.HubHostUiItem
import com.cynthia.uitv.state.HubToastNotice
import com.cynthia.uitv.state.LaunchingStreamState
import com.cynthia.uitv.state.QrPairingSessionUi
import com.cynthia.uitv.state.SessionConflictState
import com.cynthia.uitv.state.StreamOverlay
import com.cynthia.uitv.state.TvScreen
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File
import java.util.concurrent.atomic.AtomicLong

class MainActivity : ComponentActivity() {
    private val surfaceProvider = HardwareVideoSurfaceProvider()
    private val uiState = MutableStateFlow(CynthiaTvUiState())
    private val coverLoaderFlow = MutableStateFlow<CynthiaCoverImageLoader?>(null)

    private lateinit var tofuManager: TofuCertificateManager
    private lateinit var hostStore: JsonFileHostProfileStore
    private lateinit var prefsStore: JsonFileHostStreamPreferencesStore
    private lateinit var lanScanner: LanBridgeScanner
    private lateinit var bridgePairingClient: BridgePairingClient
    private lateinit var onboardingCoordinator: HostOnboardingCoordinator
    private lateinit var hostWatchdog: RemoteHostWatchdog
    private lateinit var networkMonitor: com.cynthia.core.network.TailscaleNetworkMonitor
    private lateinit var sessionEngine: WebRtcSessionEngine
    private lateinit var inputEngine: NativeGamepadInputEngine

    @Volatile
    private var activeApiClient: VibepolloApiClient? = null

    @Volatile
    private var activeHostCapabilities: HostCapabilities? = null

    @Volatile
    private var activeLaunchedApp: RemoteApp? = null

    private var refreshJob: Job? = null
    private var lanScanJob: Job? = null
    private var qrPairingJob: Job? = null
    private var onboardingJob: Job? = null
    private var editHostTestJob: Job? = null
    private var streamLaunchJob: Job? = null
    private var toastDismissJob: Job? = null
    private val toastSeq = AtomicLong(0L)

    private fun postHubToast(message: String, isError: Boolean = false, persistent: Boolean = false) {
        val trimmed = message.trim()
        if (trimmed.isEmpty()) return
        val id = toastSeq.incrementAndGet()
        val notice = HubToastNotice(
            id = id,
            message = trimmed,
            isError = isError,
            persistent = persistent,
        )
        uiState.update { it.copy(statusMessage = trimmed, toastNotice = notice) }
        toastDismissJob?.cancel()
        if (!persistent) {
            toastDismissJob = lifecycleScope.launch {
                delay(4_500L)
                uiState.update { s ->
                    if (s.toastNotice?.id == id) s.copy(toastNotice = null) else s
                }
            }
        }
    }

    private fun clearHubToast() {
        toastDismissJob?.cancel()
        toastDismissJob = null
        uiState.update { it.copy(toastNotice = null) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        tofuManager = TofuCertificateManager(
            pinStore = JsonFileCertPinStore(File(filesDir, "tofu-cert-pins.json"))
        )
        hostStore = JsonFileHostProfileStore(File(filesDir, "hosts.json"))
        prefsStore = JsonFileHostStreamPreferencesStore(File(filesDir, "stream-prefs.json"))
        lanScanner = LanBridgeScanner()
        bridgePairingClient = BridgePairingClient()
        onboardingCoordinator = HostOnboardingCoordinator(tofuManager)
        hostWatchdog = RemoteHostWatchdog(tofuManager, lanScanner)
        networkMonitor = com.cynthia.core.network.TailscaleNetworkMonitor(applicationContext).apply { start() }
        sessionEngine = WebRtcSessionEngine(
            context = applicationContext,
            surfaceProvider = surfaceProvider,
        )

        val rumbleSink = CompositeRumbleSink(
            listOf(
                AndroidInputDeviceRumbleSink(),
                UsbHidRumbleBridge(applicationContext),
            )
        )
        inputEngine = NativeGamepadInputEngine(
            sendJson = { sessionEngine.sendInputText(it) },
            sendBinary = { sessionEngine.sendInputBinary(it) },
            rumbleSink = rumbleSink,
            onOpenRadialMenu = {
                val nextOverlay = if (uiState.value.activeOverlay == StreamOverlay.NONE) {
                    StreamOverlay.RADIAL_MENU
                } else {
                    StreamOverlay.NONE
                }
                setActiveOverlay(nextOverlay)
            },
        )
        sessionEngine.onDataChannelOpen = { inputEngine.reannounceAll() }
        sessionEngine.onDataChannelTextMessage = { inputEngine.handleHostFeedbackJson(it) }

        observeCoreFlows()
        registerBackNavigation()
        hydrateSavedHostsAndRefresh()

        val callbacks = CynthiaTvCallbacks(
            onOpenSettings = { uiState.update { it.copy(screen = TvScreen.SETTINGS) } },
            onCloseSettings = { uiState.update { it.copy(screen = TvScreen.HUB) } },
            onSelectSettingsCategory = { cat -> uiState.update { it.copy(settingsCategory = cat) } },
            onSelectHost = { id -> selectHostById(id) },
            onDeleteHost = { id -> deleteHostById(id) },
            onOpenHostMenu = { id -> uiState.update { it.copy(hostMenuHostId = id, switchHostModalOpen = false) } },
            onCloseHostMenu = { uiState.update { it.copy(hostMenuHostId = null) } },
            onOpenSwitchHost = { uiState.update { it.copy(switchHostModalOpen = true, hostMenuHostId = null) } },
            onCloseSwitchHost = { uiState.update { it.copy(switchHostModalOpen = false) } },
            onOpenEditHost = { id -> openEditHostModal(id) },
            onCloseEditHost = { closeEditHostModal() },
            onUpdateEditHostName = { name ->
                uiState.update { it.copy(editHostModal = it.editHostModal.copy(displayName = name, errorText = "")) }
            },
            onUpdateEditHostAddress = { addr ->
                uiState.update { it.copy(editHostModal = it.editHostModal.copy(hostAddress = addr, errorText = "")) }
            },
            onUpdateEditHostMac = { mac ->
                uiState.update { it.copy(editHostModal = it.editHostModal.copy(macAddress = mac, errorText = "")) }
            },
            onTestEditHostConnection = { testEditHostConnection() },
            onResetHostTofuCert = { id -> resetHostTofuCert(id) },
            onRePairHost = { id -> rePairHost(id) },
            onWakeHost = { id -> wakeHost(id) },
            onSaveEditHost = { saveEditHost() },
            onRefreshHosts = { refreshSelectedHost(userInitiated = true) },
            onAddHost = { openAddHostModal() },
            onCloseAddHost = { closeAddHostModal() },
            onSelectAddHostMode = { mode ->
                cancelQrPairing()
                uiState.update {
                    it.copy(
                        addHostModal = it.addHostModal.copy(
                            mode = mode,
                            errorText = "",
                            statusText = "",
                            qrSession = null,
                        )
                    )
                }
            },
            onUpdateAddHostAddress = { addr ->
                uiState.update { it.copy(addHostModal = it.addHostModal.copy(hostAddress = addr, errorText = "")) }
            },
            onUpdateAddHostDisplayName = { name ->
                uiState.update { it.copy(addHostModal = it.addHostModal.copy(displayName = name)) }
            },
            onScanLanForHost = { scanLanForBridge() },
            onStartQrPairing = { addr, name -> startQrPairing(addr, name) },
            onSubmitDirectCredentials = { addr, name, user, pass ->
                submitDirectCredentials(addr, name, user, pass)
            },
            onSubmitDirectToken = { addr, name, token ->
                submitDirectToken(addr, name, token)
            },
            onLaunchApp = { app -> launchApp(app, forceCloseFirst = false) },
            onQuitRunningHostAppFromHub = { quitRunningHostAppFromHub() },
            onForceLaunchConflict = {
                val conflict = uiState.value.sessionConflict
                uiState.update { it.copy(sessionConflict = null) }
                if (conflict != null) {
                    launchApp(conflict.app, forceCloseFirst = true)
                }
            },
            onDismissConflict = { uiState.update { it.copy(sessionConflict = null) } },
            onCancelLaunching = { cancelStreamLaunch() },
            onUpdatePreferences = { prefs ->
                val hostId = uiState.value.selectedHost?.profile?.id ?: prefs.hostId
                val normalized = prefs.copy(hostId = hostId)
                prefsStore.save(normalized)
                uiState.update { it.copy(preferences = normalized) }
            },
            onUpdateDeadzonePct = { pct ->
                val clamped = pct.coerceIn(0, 25)
                inputEngine.setGlobalInnerDeadzone(clamped / 100f)
                uiState.update { it.copy(stickDeadzonePct = clamped) }
            },
            onUpdateStickMouseSpeed = { speed ->
                val clamped = speed.coerceIn(5, 30)
                inputEngine.options = inputEngine.options.copy(stickMouseSpeedLevel = clamped)
                uiState.update { it.copy(stickMouseSpeedLevel = clamped) }
            },
            onUpdateStickMouseCurve = { curve ->
                inputEngine.options = inputEngine.options.copy(stickMouseCurve = curve)
                uiState.update { it.copy(stickMouseCurve = curve) }
            },
            onSelectOverlay = { overlay -> setActiveOverlay(overlay) },
            onToggleStickMouse = {
                val enabled = inputEngine.toggleStickMouse()
                uiState.update { it.copy(stickMouseEnabled = enabled) }
            },
            onToggleTelemetryHud = {
                val nextEnabled = !uiState.value.telemetryHudEnabled
                sessionEngine.setTelemetrySamplingEnabled(nextEnabled)
                uiState.update { it.copy(telemetryHudEnabled = nextEnabled) }
            },
            onToggleAudioMute = {
                val nextMuted = !uiState.value.audioMuted
                sessionEngine.setAudioMuted(nextMuted)
                uiState.update { it.copy(audioMuted = nextMuted) }
            },
            onRequestInstantIdr = { sessionEngine.requestInstantIdr() },
            onApplyReconnect = { bitrateKbps, pacingMode ->
                applyAndReconnect(bitrateKbps, pacingMode)
            },
            onSendPcShortcut = { sc -> inputEngine.sendKeyCombo(sc.domCodes) },
            onDisconnectStream = { disconnectStream(quitHostApp = false) },
            onQuitHostApp = { disconnectStream(quitHostApp = true) },
            onApproveCertRotation = { prompt ->
                tofuManager.approveRotation(prompt)
                refreshSelectedHost()
            },
            onRejectCertRotation = { hostKey ->
                tofuManager.rejectRotation(hostKey)
                uiState.update { it.copy(statusMessage = "Rejected rotated certificate for $hostKey.") }
            },
        )

        setContent {
            val state by uiState.collectAsState()
            val coverLoader by coverLoaderFlow.collectAsState()
            CynthiaTvAppShell(
                state = state,
                callbacks = callbacks,
                surfaceProvider = surfaceProvider,
                coverLoader = coverLoader,
            )
        }
    }

    private fun registerBackNavigation() {
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    val state = uiState.value
                    val certPrompt = state.pendingCertRotation
                    when {
                        state.editHostModal.visible -> closeEditHostModal()
                        state.hostMenuHostId != null -> uiState.update { it.copy(hostMenuHostId = null) }
                        state.switchHostModalOpen -> uiState.update { it.copy(switchHostModalOpen = false) }
                        state.addHostModal.visible -> closeAddHostModal()
                        state.sessionConflict != null -> uiState.update { it.copy(sessionConflict = null) }
                        certPrompt != null -> tofuManager.rejectRotation(certPrompt.hostKey)
                        state.launchingStream != null -> cancelStreamLaunch()
                        state.screen == TvScreen.SETTINGS -> uiState.update { it.copy(screen = TvScreen.HUB) }
                        state.screen == TvScreen.STREAMING -> {
                            val next = if (state.activeOverlay == StreamOverlay.NONE) {
                                StreamOverlay.RADIAL_MENU
                            } else {
                                StreamOverlay.NONE
                            }
                            setActiveOverlay(next)
                        }

                        else -> {
                            isEnabled = false
                            onBackPressedDispatcher.onBackPressed()
                        }
                    }
                }
            }
        )
    }

    private fun deviceNameForPairing(): String {
        val model = Build.MODEL?.trim().orEmpty()
        return if (model.isNotEmpty()) "Android TV ($model)" else "Cynthia Android TV"
    }

    private fun sanitizeHostInput(raw: String): String {
        var cleaned = raw.trim()
        cleaned = cleaned.removePrefix("https://").removePrefix("http://")
        cleaned = cleaned.substringBefore("/")
        // Strip optional :port suffix (IPv4 or hostname)
        if (cleaned.count { it == ':' } == 1) {
            cleaned = cleaned.substringBefore(":")
        }
        return cleaned.trim()
    }

    private fun hydrateSavedHostsAndRefresh(preferredHostId: String? = null) {
        val saved = hostStore.listHosts()
        val hostItems = saved.map { rec ->
            HubHostUiItem(
                profile = rec.profile,
                route = TailscaleHostClassifier.classifyRoute(rec.profile.hostAddress),
            )
        }
        val selectedId = preferredHostId?.takeIf { id -> hostItems.any { it.profile.id == id } }
            ?: uiState.value.selectedHostId?.takeIf { id -> hostItems.any { it.profile.id == id } }
            ?: hostItems.firstOrNull()?.profile?.id

        val selectedProfile = hostItems.firstOrNull { it.profile.id == selectedId }?.profile
        val loadedPrefs = if (selectedProfile != null) {
            loadOrCreatePrefs(selectedProfile)
        } else {
            HostStreamPreferences(hostId = "default")
        }

        uiState.update {
            it.copy(
                hosts = hostItems,
                selectedHostId = selectedId,
                preferences = loadedPrefs,
                apps = if (selectedId == null) emptyList() else it.apps,
            )
        }

        if (selectedId != null) {
            rebuildClientForSelectedHost(selectedId)
            refreshSelectedHost()
        } else {
            swapCoverLoader(null)
            activeApiClient = null
            activeHostCapabilities = null
        }
    }

    private fun loadOrCreatePrefs(profile: HostProfile): HostStreamPreferences {
        val existing = prefsStore.get(profile.id)
        if (existing != null) return existing
        val defaultType = StreamProfileResolver.detectDefaultProfileType(
            hostAddress = profile.hostAddress,
            vpnState = uiState.value.vpnState,
        )
        return HostStreamPreferences(
            hostId = profile.id,
            profileType = defaultType,
            autoSelectProfile = true,
        )
    }

    private fun rebuildClientForSelectedHost(hostId: String) {
        val record = hostStore.getHost(hostId) ?: return
        val client = VibepolloApiClient(
            host = record.profile.hostAddress,
            port = record.profile.vibepolloPort,
            apiTokenProvider = { hostStore.getHost(hostId)?.apiToken.orEmpty() },
            tofuManager = tofuManager,
            onRotationDetected = { prompt ->
                uiState.update { it.copy(pendingCertRotation = prompt) }
            },
        )
        activeApiClient = client
        swapCoverLoader(CynthiaCoverImageLoader(applicationContext, client.createAuthenticatedCoverClient()))
    }

    private fun swapCoverLoader(next: CynthiaCoverImageLoader?) {
        val prev = coverLoaderFlow.value
        coverLoaderFlow.value = next
        if (prev != null && prev !== next) {
            prev.shutdown()
        }
    }

    private fun selectHostById(hostId: String) {
        val record = hostStore.getHost(hostId) ?: return
        val prefs = loadOrCreatePrefs(record.profile)
        uiState.update {
            it.copy(
                selectedHostId = hostId,
                preferences = prefs,
                apps = emptyList(),
                statusMessage = "Connecting to ${record.profile.name}…",
            )
        }
        rebuildClientForSelectedHost(hostId)
        refreshSelectedHost()
    }

    private fun deleteHostById(hostId: String) {
        val removed = hostStore.getHost(hostId)
        if (removed != null) {
            tofuManager.clearPin(removed.profile.hostAddress, removed.profile.vibepolloPort)
        }
        hostStore.removeHost(hostId)
        prefsStore.remove(hostId)
        editHostTestJob?.cancel()
        editHostTestJob = null
        uiState.update {
            it.copy(
                screen = TvScreen.HUB,
                hostMenuHostId = null,
                switchHostModalOpen = false,
                editHostModal = EditHostModalState(visible = false),
                apps = emptyList(),
                statusMessage = "Removed host.",
            )
        }
        hydrateSavedHostsAndRefresh()
    }

    private fun quitRunningHostAppFromHub() {
        val selectedHost = uiState.value.selectedHost ?: return
        val runningTitle = uiState.value.apps.firstOrNull { it.app.running }?.app?.title
        val client = activeApiClient ?: run {
            rebuildClientForSelectedHost(selectedHost.profile.id)
            activeApiClient
        } ?: return
        lifecycleScope.launch {
            val label = runningTitle ?: "active app"
            uiState.update { it.copy(isClosingHostApp = true) }
            postHubToast("Closing $label on ${selectedHost.profile.name}…", persistent = true)
            val result = runCatching { client.closeHostAppAndWaitIdle() }
            uiState.update { it.copy(isClosingHostApp = false) }
            if (result.isSuccess) {
                postHubToast("Closed $label.")
            } else {
                val msg = result.exceptionOrNull()?.message ?: "Failed to close $label."
                Log.w("CynthiaSession", "Quit active host app failed: $msg", result.exceptionOrNull())
                postHubToast(msg, isError = true)
            }
            refreshSelectedHost(userInitiated = false)
        }
    }

    private fun openEditHostModal(hostId: String) {
        val record = hostStore.getHost(hostId) ?: return
        editHostTestJob?.cancel()
        val pin = tofuManager.getPin(record.profile.hostAddress, record.profile.vibepolloPort)
        val preview = pin?.sha256Hex?.let { CertFingerprint.formatColonHex(it) }.orEmpty()
        uiState.update {
            it.copy(
                screen = TvScreen.HUB,
                hostMenuHostId = null,
                editHostModal = EditHostModalState(
                    visible = true,
                    hostId = record.profile.id,
                    displayName = record.profile.name,
                    hostAddress = record.profile.hostAddress,
                    macAddress = record.profile.macAddress.orEmpty(),
                    vibepolloPort = record.profile.vibepolloPort,
                    bridgePort = record.profile.bridgePort,
                    pinnedCertPreview = preview,
                ),
            )
        }
    }

    private fun closeEditHostModal() {
        editHostTestJob?.cancel()
        editHostTestJob = null
        uiState.update { it.copy(editHostModal = EditHostModalState(visible = false)) }
    }

    private fun testEditHostConnection() {
        val modal = uiState.value.editHostModal
        val cleanHost = sanitizeHostInput(modal.hostAddress)
        if (cleanHost.isEmpty()) {
            uiState.update {
                it.copy(editHostModal = it.editHostModal.copy(errorText = "Enter a valid LAN IP, Tailscale 100.x.y.z, or MagicDNS hostname."))
            }
            return
        }
        val token = hostStore.getHost(modal.hostId)?.apiToken.orEmpty()
        editHostTestJob?.cancel()
        editHostTestJob = lifecycleScope.launch {
            uiState.update {
                it.copy(
                    editHostModal = it.editHostModal.copy(
                        isTesting = true,
                        errorText = "",
                        statusText = "Testing connection to $cleanHost:${modal.vibepolloPort}…",
                    )
                )
            }
            val status = hostWatchdog.checkHost(
                host = cleanHost,
                apiToken = token,
                vibepolloPort = modal.vibepolloPort,
                bridgePort = modal.bridgePort,
            )
            when (status) {
                is HostWatchdogStatus.OnlineDirect -> uiState.update {
                    it.copy(
                        editHostModal = it.editHostModal.copy(
                            isTesting = false,
                            errorText = "",
                            statusText = "Connected! ${status.route.badgeLabel} is online.",
                        )
                    )
                }

                is HostWatchdogStatus.BridgeUpVibepolloDown -> uiState.update {
                    it.copy(
                        editHostModal = it.editHostModal.copy(
                            isTesting = false,
                            errorText = "",
                            statusText = "Bridge (:47991) online, but Vibepollo (:47990) is not responding yet.",
                        )
                    )
                }

                is HostWatchdogStatus.CertificateRotated -> uiState.update {
                    it.copy(
                        editHostModal = it.editHostModal.copy(
                            isTesting = false,
                            statusText = "",
                            errorText = "Certificate changed on $cleanHost. Use Reset TOFU Cert and re-pair if expected.",
                        )
                    )
                }

                is HostWatchdogStatus.UnpinnedHost -> uiState.update {
                    it.copy(
                        editHostModal = it.editHostModal.copy(
                            isTesting = false,
                            statusText = "",
                            errorText = "Reachable, but no TOFU certificate is pinned for $cleanHost yet. Re-pair to pin.",
                        )
                    )
                }

                is HostWatchdogStatus.AuthFailed -> uiState.update {
                    it.copy(
                        editHostModal = it.editHostModal.copy(
                            isTesting = false,
                            statusText = "",
                            errorText = status.detail,
                        )
                    )
                }

                is HostWatchdogStatus.HostAsleepOrUnreachable -> uiState.update {
                    it.copy(
                        editHostModal = it.editHostModal.copy(
                            isTesting = false,
                            statusText = "",
                            errorText = status.detail,
                        )
                    )
                }
            }
        }
    }

    private fun resetHostTofuCert(hostId: String) {
        val record = hostStore.getHost(hostId) ?: return
        tofuManager.clearPin(record.profile.hostAddress, record.profile.vibepolloPort)
        val editedHost = sanitizeHostInput(uiState.value.editHostModal.hostAddress)
        if (editedHost.isNotEmpty() && !editedHost.equals(record.profile.hostAddress, ignoreCase = true)) {
            tofuManager.clearPin(editedHost, record.profile.vibepolloPort)
        }
        val updatedProfile = record.profile.copy(pinnedCertSha256 = null)
        hostStore.upsertHost(record.copy(profile = updatedProfile))
        uiState.update {
            it.copy(
                editHostModal = if (it.editHostModal.visible && it.editHostModal.hostId == hostId) {
                    it.editHostModal.copy(
                        pinnedCertPreview = "",
                        errorText = "",
                        statusText = "Pinned TOFU certificate cleared. Re-pair host to trust & pin a new certificate.",
                    )
                } else {
                    it.editHostModal
                },
                statusMessage = "Cleared TOFU certificate for ${record.profile.name}.",
            )
        }
    }

    private fun rePairHost(hostId: String) {
        val record = hostStore.getHost(hostId) ?: return
        tofuManager.clearPin(record.profile.hostAddress, record.profile.vibepolloPort)
        cancelAddHostJobs()
        uiState.update {
            it.copy(
                hostMenuHostId = null,
                editHostModal = EditHostModalState(visible = false),
                addHostModal = AddHostModalState(
                    visible = true,
                    mode = AddHostMode.QR_PAIR,
                    hostAddress = record.profile.hostAddress,
                    displayName = record.profile.name,
                    statusText = "Pinned TOFU cert cleared. Start QR pairing or sign in directly on :47990 to re-pair ${record.profile.name}.",
                ),
            )
        }
    }

    private fun wakeHost(hostId: String) {
        val record = hostStore.getHost(hostId) ?: return
        val mac = record.profile.macAddress?.trim().orEmpty()
        uiState.update { it.copy(hostMenuHostId = null) }
        if (mac.isEmpty()) {
            uiState.update {
                it.copy(
                    statusMessage = "No MAC address configured for ${record.profile.name}. Add it in Edit Host to enable Wake-on-LAN.",
                )
            }
            openEditHostModal(hostId)
            return
        }
        lifecycleScope.launch {
            uiState.update { it.copy(statusMessage = "Sending Wake-on-LAN packet to ${record.profile.name} ($mac)…") }
            val result = WakeOnLanSender.sendMagicPacket(
                macAddress = mac,
                hostAddress = record.profile.hostAddress,
            )
            uiState.update {
                it.copy(
                    statusMessage = result.getOrElse { err ->
                        "Wake-on-LAN failed: ${err.message ?: "unknown error"}"
                    }
                )
            }
        }
    }

    private fun saveEditHost() {
        val modal = uiState.value.editHostModal
        val existing = hostStore.getHost(modal.hostId) ?: return
        val cleanHost = sanitizeHostInput(modal.hostAddress)
        if (cleanHost.isEmpty()) {
            uiState.update {
                it.copy(editHostModal = it.editHostModal.copy(errorText = "Host address cannot be empty."))
            }
            return
        }
        val rawMac = modal.macAddress.trim()
        val normalizedMac = if (rawMac.isEmpty()) {
            null
        } else {
            WakeOnLanSender.normalizeMacAddress(rawMac) ?: run {
                uiState.update {
                    it.copy(
                        editHostModal = it.editHostModal.copy(
                            errorText = "Invalid MAC address format. Expected AA:BB:CC:DD:EE:FF."
                        )
                    )
                }
                return
            }
        }

        val finalName = modal.displayName.trim().ifEmpty { cleanHost }
        val addressChanged = !cleanHost.equals(existing.profile.hostAddress, ignoreCase = true)
        val updatedProfile = existing.profile.copy(
            name = finalName,
            hostAddress = cleanHost,
            macAddress = normalizedMac,
            profileType = StreamProfileResolver.detectDefaultProfileType(cleanHost, uiState.value.vpnState),
            pinnedCertSha256 = if (addressChanged) null else existing.profile.pinnedCertSha256,
        )
        hostStore.upsertHost(existing.copy(profile = updatedProfile))
        editHostTestJob?.cancel()
        editHostTestJob = null
        uiState.update {
            it.copy(
                editHostModal = EditHostModalState(visible = false),
                statusMessage = "Saved changes for $finalName.",
            )
        }
        hydrateSavedHostsAndRefresh(preferredHostId = updatedProfile.id)
    }

    private fun refreshSelectedHost(userInitiated: Boolean = false) {
        val selectedId = uiState.value.selectedHostId ?: return
        val record = hostStore.getHost(selectedId) ?: return
        if (activeApiClient == null || activeApiClient?.host != record.profile.hostAddress) {
            rebuildClientForSelectedHost(selectedId)
        }
        val client = activeApiClient ?: return

        refreshJob?.cancel()
        refreshJob = lifecycleScope.launch {
            uiState.update { it.copy(isRefreshingHost = true, statusMessage = "Checking ${record.profile.name} (:47990)…") }
            if (userInitiated) {
                postHubToast("Refreshing ${record.profile.name}…", persistent = true)
            }
            val status = hostWatchdog.checkHost(
                host = record.profile.hostAddress,
                apiToken = record.apiToken,
                vibepolloPort = record.profile.vibepolloPort,
                bridgePort = record.profile.bridgePort,
            )

            updateHostWatchdogStatus(selectedId, status)

            when (status) {
                is HostWatchdogStatus.OnlineDirect -> {
                    try {
                        activeHostCapabilities = runCatching { client.getCapabilities() }.getOrNull()
                        val snapshot = client.getApps()
                        val appItems = snapshot.apps.map { app ->
                            HubAppUiItem(
                                app = app,
                                coverUrl = if (app.artworkAvailable) client.buildCoverUrl(app) else null,
                            )
                        }
                        val summary = "${appItems.size} app${if (appItems.size == 1) "" else "s"} ready • ${status.route.badgeLabel}"
                        uiState.update {
                            it.copy(
                                isRefreshingHost = false,
                                apps = appItems,
                                statusMessage = summary,
                            )
                        }
                        if (userInitiated) {
                            postHubToast("Refreshed ${record.profile.name} (${appItems.size} apps).")
                        }
                    } catch (authErr: VibepolloAuthException) {
                        val msg = "Token rejected (${authErr.httpStatus}). Re-pair via Add Host."
                        uiState.update { it.copy(isRefreshingHost = false, apps = emptyList()) }
                        postHubToast(msg, isError = true)
                    } catch (err: Exception) {
                        if (err is CancellationException) throw err
                        val msg = err.message ?: "Failed to load applications."
                        uiState.update { it.copy(isRefreshingHost = false) }
                        postHubToast(msg, isError = true)
                    }
                }

                is HostWatchdogStatus.CertificateRotated -> {
                    uiState.update {
                        it.copy(
                            isRefreshingHost = false,
                            pendingCertRotation = status.prompt,
                            statusMessage = "Host certificate changed — review SHA-256 fingerprint.",
                        )
                    }
                }

                is HostWatchdogStatus.BridgeUpVibepolloDown -> {
                    uiState.update {
                        it.copy(
                            isRefreshingHost = false,
                            apps = emptyList(),
                            statusMessage = "Cynthia Bridge online — waiting for Vibepollo (:47990)…",
                        )
                    }
                    if (userInitiated) {
                        postHubToast("Bridge online — waiting for Vibepollo (:47990)…", isError = true)
                    }
                }

                is HostWatchdogStatus.HostAsleepOrUnreachable -> {
                    uiState.update {
                        it.copy(
                            isRefreshingHost = false,
                            apps = emptyList(),
                            statusMessage = "Host unreachable on :47990 and :47991.",
                        )
                    }
                    if (userInitiated) {
                        postHubToast("${record.profile.name} is unreachable.", isError = true)
                    }
                }

                is HostWatchdogStatus.AuthFailed -> {
                    uiState.update {
                        it.copy(
                            isRefreshingHost = false,
                            apps = emptyList(),
                            statusMessage = status.detail,
                        )
                    }
                    postHubToast(status.detail, isError = true)
                }

                is HostWatchdogStatus.UnpinnedHost -> {
                    uiState.update {
                        it.copy(
                            isRefreshingHost = false,
                            apps = emptyList(),
                            statusMessage = "Host certificate not pinned yet — re-add host to pin.",
                        )
                    }
                    postHubToast("Host certificate not pinned yet — re-pair host.", isError = true)
                }
            }
        }
    }

    private fun updateHostWatchdogStatus(hostId: String, status: HostWatchdogStatus) {
        uiState.update { state ->
            val updatedHosts = state.hosts.map { item ->
                if (item.profile.id != hostId) {
                    item
                } else {
                    item.copy(
                        watchdogStatus = status,
                        bridgeOnline = status is HostWatchdogStatus.BridgeUpVibepolloDown,
                    )
                }
            }
            state.copy(hosts = updatedHosts)
        }
    }

    private fun openAddHostModal() {
        cancelAddHostJobs()
        uiState.update {
            it.copy(
                addHostModal = AddHostModalState(
                    visible = true,
                    mode = AddHostMode.QR_PAIR,
                    statusText = "Click Scan LAN to auto-find your PC, or enter a LAN / Tailscale IP.",
                )
            )
        }
    }

    private fun closeAddHostModal() {
        cancelAddHostJobs()
        uiState.update { it.copy(addHostModal = AddHostModalState(visible = false)) }
    }

    private fun cancelQrPairing() {
        qrPairingJob?.cancel()
        qrPairingJob = null
    }

    private fun cancelAddHostJobs() {
        lanScanJob?.cancel()
        lanScanJob = null
        cancelQrPairing()
        onboardingJob?.cancel()
        onboardingJob = null
    }

    private fun scanLanForBridge() {
        lanScanJob?.cancel()
        cancelQrPairing()
        lanScanJob = lifecycleScope.launch {
            uiState.update {
                it.copy(
                    addHostModal = it.addHostModal.copy(
                        isScanningLan = true,
                        errorText = "",
                        statusText = "Scanning local LAN for Cynthia Bridge (:47991)…",
                        qrSession = null,
                    )
                )
            }
            val savedHints = hostStore.listHosts().map { it.profile.hostAddress }
            val hit = runCatching {
                lanScanner.scanLan(
                    savedHostHints = savedHints,
                    onProgress = { progress ->
                        uiState.update {
                            it.copy(addHostModal = it.addHostModal.copy(statusText = progress))
                        }
                    },
                )
            }.getOrNull()

            if (hit != null) {
                uiState.update {
                    it.copy(
                        addHostModal = it.addHostModal.copy(
                            isScanningLan = false,
                            hostAddress = hit.ip,
                            displayName = hit.hostname,
                            mode = AddHostMode.QR_PAIR,
                            statusText = "Found ${hit.hostname} (${hit.ip}) — starting QR pairing…",
                        )
                    )
                }
                startQrPairing(hit.ip, hit.hostname)
            } else {
                uiState.update {
                    it.copy(
                        addHostModal = it.addHostModal.copy(
                            isScanningLan = false,
                            statusText = "",
                            errorText = "No Cynthia Bridge (:47991) found on LAN. Enter your PC's IP or Tailscale 100.x.y.z address above.",
                        )
                    )
                }
            }
        }
    }

    private fun startQrPairing(rawHost: String, displayName: String) {
        val cleanHost = sanitizeHostInput(rawHost)
        if (cleanHost.isEmpty()) {
            uiState.update {
                it.copy(addHostModal = it.addHostModal.copy(errorText = "Enter a host IP or click Scan LAN first."))
            }
            return
        }
        cancelQrPairing()
        qrPairingJob = lifecycleScope.launch {
            uiState.update {
                it.copy(
                    addHostModal = it.addHostModal.copy(
                        hostAddress = cleanHost,
                        isBusy = true,
                        errorText = "",
                        statusText = "Requesting QR & 4-digit PIN from $cleanHost:47991…",
                        qrSession = null,
                    )
                )
            }

            when (val started = bridgePairingClient.startPairing(
                host = cleanHost,
                deviceName = deviceNameForPairing(),
                clientPlatform = "android-tv",
            )) {
                is PairStartResult.Started -> {
                    val session = started.session
                    val resolvedName = displayName.trim().ifEmpty { session.hostName }
                    val verificationUrl = session.verificationUrl.ifBlank {
                        "http://$cleanHost:${HostProfile.DEFAULT_BRIDGE_PORT}/pair"
                    }
                    val verificationUrlComplete = session.verificationUrlComplete.ifBlank {
                        "$verificationUrl?pin=${session.pin}"
                    }
                    var remaining = session.expiresIn.coerceAtLeast(10)
                    val pollIntervalMs = session.pollIntervalMs.coerceIn(1000L, 5000L)

                    uiState.update {
                        it.copy(
                            addHostModal = it.addHostModal.copy(
                                isBusy = false,
                                displayName = resolvedName,
                                errorText = "",
                                statusText = if (session.hasSavedHostToken) {
                                    "Scan QR with your phone for one-tap approval, or open the URL and enter the PIN."
                                } else {
                                    "Scan QR with your phone or open the URL above and enter the 4-digit PIN."
                                },
                                qrSession = QrPairingSessionUi(
                                    pin = session.pin,
                                    verificationUrl = verificationUrl,
                                    verificationUrlComplete = verificationUrlComplete,
                                    hostName = resolvedName,
                                    remainingSeconds = remaining,
                                ),
                            )
                        )
                    }

                    var elapsedSincePollMs = 0L
                    while (isActive && remaining > 0) {
                        delay(1_000L)
                        remaining = (remaining - 1).coerceAtLeast(0)
                        elapsedSincePollMs += 1_000L
                        uiState.update { s ->
                            val curQr = s.addHostModal.qrSession ?: return@update s
                            s.copy(
                                addHostModal = s.addHostModal.copy(
                                    qrSession = curQr.copy(
                                        remainingSeconds = remaining,
                                        expired = remaining <= 0,
                                    )
                                )
                            )
                        }

                        if (elapsedSincePollMs >= pollIntervalMs) {
                            elapsedSincePollMs = 0L
                            when (val poll = bridgePairingClient.pollPairing(cleanHost, session.deviceCode)) {
                                is PairPollResult.Approved -> {
                                    uiState.update {
                                        it.copy(
                                            addHostModal = it.addHostModal.copy(
                                                isBusy = true,
                                                errorText = "",
                                                statusText = "Approved! Pinning direct :47990 TLS certificate…",
                                            )
                                        )
                                    }
                                    val finalName = displayName.trim().ifEmpty { poll.hostName }
                                    val result = onboardingCoordinator.completeWithBearerToken(
                                        host = cleanHost,
                                        apiToken = poll.token,
                                        displayName = finalName,
                                    )
                                    handleOnboardingCompletion(result)
                                    return@launch
                                }

                                is PairPollResult.Pending -> {
                                    remaining = poll.expiresIn.coerceAtLeast(0)
                                }

                                PairPollResult.Locked -> {
                                    uiState.update { s ->
                                        s.copy(
                                            addHostModal = s.addHostModal.copy(
                                                statusText = "",
                                                errorText = "Pairing locked after 5 failed attempts. Select Refresh Code.",
                                                qrSession = s.addHostModal.qrSession?.copy(locked = true, remainingSeconds = 0),
                                            )
                                        )
                                    }
                                    return@launch
                                }

                                PairPollResult.Expired -> {
                                    uiState.update { s ->
                                        s.copy(
                                            addHostModal = s.addHostModal.copy(
                                                statusText = "",
                                                errorText = "Pairing code expired. Select Refresh Code.",
                                                qrSession = s.addHostModal.qrSession?.copy(expired = true, remainingSeconds = 0),
                                            )
                                        )
                                    }
                                    return@launch
                                }

                                is PairPollResult.Unsupported -> {
                                    uiState.update {
                                        it.copy(
                                            addHostModal = it.addHostModal.copy(
                                                mode = AddHostMode.CREDENTIALS,
                                                qrSession = null,
                                                statusText = "",
                                                errorText = "Bridge does not support QR pairing (HTTP ${poll.httpStatus}). Sign in directly on :47990.",
                                            )
                                        )
                                    }
                                    return@launch
                                }

                                is PairPollResult.TransientError -> {
                                    // Keep polling until TTL expires.
                                }
                            }
                        }
                    }

                    uiState.update { s ->
                        s.copy(
                            addHostModal = s.addHostModal.copy(
                                statusText = "",
                                errorText = "Pairing code expired. Select Refresh Code.",
                                qrSession = s.addHostModal.qrSession?.copy(expired = true, remainingSeconds = 0),
                            )
                        )
                    }
                }

                is PairStartResult.Unsupported -> {
                    uiState.update {
                        it.copy(
                            addHostModal = it.addHostModal.copy(
                                isBusy = false,
                                mode = AddHostMode.CREDENTIALS,
                                statusText = "",
                                errorText = "Bridge at $cleanHost does not support QR pairing (HTTP ${started.httpStatus}). Sign in directly on :47990.",
                            )
                        )
                    }
                }

                is PairStartResult.Forbidden -> {
                    uiState.update {
                        it.copy(
                            addHostModal = it.addHostModal.copy(
                                isBusy = false,
                                statusText = "",
                                errorText = started.detail,
                            )
                        )
                    }
                }

                is PairStartResult.Error -> {
                    uiState.update {
                        it.copy(
                            addHostModal = it.addHostModal.copy(
                                isBusy = false,
                                statusText = "",
                                errorText = "${started.detail} (You can also switch to Vibepollo Login or Paste Token for Bridge-free :47990 pairing.)",
                            )
                        )
                    }
                }
            }
        }
    }

    private fun submitDirectCredentials(
        rawHost: String,
        displayName: String,
        username: String,
        password: String,
    ) {
        val cleanHost = sanitizeHostInput(rawHost)
        if (cleanHost.isEmpty()) {
            uiState.update { it.copy(addHostModal = it.addHostModal.copy(errorText = "Enter a host IP or Tailscale address.")) }
            return
        }
        onboardingJob?.cancel()
        onboardingJob = lifecycleScope.launch {
            uiState.update {
                it.copy(
                    addHostModal = it.addHostModal.copy(
                        hostAddress = cleanHost,
                        isBusy = true,
                        errorText = "",
                        statusText = "Authenticating with https://$cleanHost:47990 and pinning certificate…",
                    )
                )
            }
            val result = onboardingCoordinator.completeWithCredentials(
                host = cleanHost,
                username = username.trim(),
                password = password,
                displayName = displayName.trim(),
            )
            handleOnboardingCompletion(result)
        }
    }

    private fun submitDirectToken(
        rawHost: String,
        displayName: String,
        token: String,
    ) {
        val cleanHost = sanitizeHostInput(rawHost)
        if (cleanHost.isEmpty()) {
            uiState.update { it.copy(addHostModal = it.addHostModal.copy(errorText = "Enter a host IP or Tailscale address.")) }
            return
        }
        onboardingJob?.cancel()
        onboardingJob = lifecycleScope.launch {
            uiState.update {
                it.copy(
                    addHostModal = it.addHostModal.copy(
                        hostAddress = cleanHost,
                        isBusy = true,
                        errorText = "",
                        statusText = "Verifying Bearer token against https://$cleanHost:47990…",
                    )
                )
            }
            val result = onboardingCoordinator.completeWithBearerToken(
                host = cleanHost,
                apiToken = token.trim(),
                displayName = displayName.trim(),
            )
            handleOnboardingCompletion(result)
        }
    }

    private fun handleOnboardingCompletion(result: OnboardingResult) {
        when (result) {
            is OnboardingResult.Paired -> {
                hostStore.upsertHost(
                    SavedHostRecord(
                        profile = result.hostProfile,
                        apiToken = result.apiToken,
                    )
                )
                val savedId = hostStore.listHosts().firstOrNull {
                    it.profile.hostAddress.equals(result.hostProfile.hostAddress, ignoreCase = true) &&
                        it.profile.vibepolloPort == result.hostProfile.vibepolloPort
                }?.profile?.id ?: result.hostProfile.id

                cancelAddHostJobs()
                uiState.update {
                    it.copy(
                        addHostModal = AddHostModalState(visible = false),
                        statusMessage = "Paired ${result.hostProfile.name} (TOFU SHA-256 pinned).",
                    )
                }
                hydrateSavedHostsAndRefresh(preferredHostId = savedId)
            }

            is OnboardingResult.AuthFailed -> {
                uiState.update {
                    it.copy(
                        addHostModal = it.addHostModal.copy(
                            isBusy = false,
                            statusText = "",
                            errorText = result.detail,
                        )
                    )
                }
            }

            is OnboardingResult.Unreachable -> {
                uiState.update {
                    it.copy(
                        addHostModal = it.addHostModal.copy(
                            isBusy = false,
                            statusText = "",
                            errorText = result.detail,
                        )
                    )
                }
            }
        }
    }

    private fun launchApp(app: RemoteApp, forceCloseFirst: Boolean) {
        val selectedHost = uiState.value.selectedHost ?: return
        val client = activeApiClient ?: run {
            rebuildClientForSelectedHost(selectedHost.profile.id)
            activeApiClient
        } ?: return

        streamLaunchJob?.cancel()
        activeLaunchedApp = app

        val resolvedProfile = StreamProfileResolver.resolve(
            hostAddress = selectedHost.profile.hostAddress,
            prefs = uiState.value.preferences,
            hostMaxBitrateKbps = activeHostCapabilities?.maxBitrateKbps ?: 150_000,
            vpnState = uiState.value.vpnState,
        )

        clearHubToast()
        uiState.update {
            it.copy(
                screen = TvScreen.STREAMING,
                activeOverlay = StreamOverlay.NONE,
                activeAppTitle = app.title,
                activeStreamRouteLabel = "${selectedHost.route.badgeLabel} • ${resolvedProfile.streamConfig.width}x${resolvedProfile.streamConfig.height} ${resolvedProfile.streamConfig.bitrateKbps / 1000} Mbps",
                launchingStream = LaunchingStreamState(
                    appTitle = app.title,
                    statusText = if (forceCloseFirst) "Closing previous host session…" else "Preparing zero-copy hardware decoder…",
                ),
            )
        }
        inputEngine.inputSuspended = false

        streamLaunchJob = lifecycleScope.launch {
            try {
                // Wait briefly for HardwareVideoSurfaceHost SurfaceView to bind its Surface
                var waitedMs = 0L
                while (surfaceProvider.currentSurface() == null && waitedMs < 1500L) {
                    delay(25L)
                    waitedMs += 25L
                }

                if (forceCloseFirst) {
                    client.closeHostAppAndWaitIdle()
                }

                sessionEngine.startSession(
                    apiClient = client,
                    app = app,
                    resolvedProfile = resolvedProfile,
                    resume = !forceCloseFirst && app.running,
                    forceLaunch = forceCloseFirst,
                    hostCapabilities = activeHostCapabilities,
                    onStatusMessage = { msg ->
                        uiState.update { s ->
                            val curLaunching = s.launchingStream
                            if (curLaunching == null) s else s.copy(
                                launchingStream = curLaunching.copy(statusText = msg)
                            )
                        }
                    },
                )
            } catch (ce: CancellationException) {
                throw ce
            } catch (conflict: VibepolloSessionConflictException) {
                Log.i("CynthiaSession", "Session conflict launching '${app.title}': ${conflict.serverError}")
                sessionEngine.stopSession(deleteRemote = false)
                uiState.update {
                    it.copy(
                        screen = TvScreen.HUB,
                        launchingStream = null,
                        activeOverlay = StreamOverlay.NONE,
                        sessionConflict = SessionConflictState(app = app, serverError = conflict.serverError),
                    )
                }
            } catch (displayLock: VibepolloDisplayLockException) {
                Log.w("CynthiaSession", "Virtual display lock launching '${app.title}': ${displayLock.serverError}", displayLock)
                sessionEngine.stopSession(deleteRemote = true)
                uiState.update {
                    it.copy(
                        screen = TvScreen.HUB,
                        launchingStream = null,
                        activeOverlay = StreamOverlay.NONE,
                    )
                }
                postHubToast(
                    "Display busy: ${displayLock.serverError}. Retry or close active host app.",
                    isError = true,
                )
                refreshSelectedHost(userInitiated = false)
            } catch (err: Exception) {
                Log.e("CynthiaSession", "Failed to launch '${app.title}': ${err.message}", err)
                sessionEngine.stopSession(deleteRemote = true)
                uiState.update {
                    it.copy(
                        screen = TvScreen.HUB,
                        launchingStream = null,
                        activeOverlay = StreamOverlay.NONE,
                    )
                }
                postHubToast(err.message ?: "Failed to launch ${app.title}.", isError = true)
                refreshSelectedHost(userInitiated = false)
            }
        }
    }

    private fun cancelStreamLaunch() {
        streamLaunchJob?.cancel()
        streamLaunchJob = null
        lifecycleScope.launch {
            sessionEngine.stopSession(deleteRemote = true)
            setActiveOverlay(StreamOverlay.NONE)
            uiState.update {
                it.copy(
                    screen = TvScreen.HUB,
                    launchingStream = null,
                    statusMessage = "Stream launch cancelled.",
                )
            }
        }
    }

    private fun applyAndReconnect(bitrateKbps: Int, pacingMode: VideoPacingMode) {
        val hostId = uiState.value.selectedHost?.profile?.id ?: uiState.value.preferences.hostId
        val updated = uiState.value.preferences.copy(
            hostId = hostId,
            customBitrateKbps = bitrateKbps,
            customPacingMode = pacingMode,
        )
        prefsStore.save(updated)
        uiState.update { it.copy(preferences = updated, activeOverlay = StreamOverlay.NONE) }
        val app = activeLaunchedApp ?: return
        launchApp(app.copy(running = true), forceCloseFirst = false)
    }

    private fun disconnectStream(quitHostApp: Boolean) {
        streamLaunchJob?.cancel()
        streamLaunchJob = null
        lifecycleScope.launch {
            sessionEngine.stopSession(deleteRemote = true)
            if (quitHostApp) {
                runCatching { activeApiClient?.closeHostAppAndWaitIdle() }
            }
            setActiveOverlay(StreamOverlay.NONE)
            uiState.update {
                it.copy(
                    screen = TvScreen.HUB,
                    launchingStream = null,
                    statusMessage = if (quitHostApp) "Closed host application." else "Disconnected from stream.",
                )
            }
            refreshSelectedHost()
        }
    }

    private fun setActiveOverlay(overlay: StreamOverlay) {
        inputEngine.inputSuspended = overlay != StreamOverlay.NONE
        uiState.update { it.copy(activeOverlay = overlay) }
    }

    private fun observeCoreFlows() {
        lifecycleScope.launch {
            networkMonitor.state.collect { vpn ->
                uiState.update { it.copy(vpnState = vpn) }
            }
        }
        lifecycleScope.launch {
            tofuManager.pendingRotation.collect { prompt ->
                uiState.update { it.copy(pendingCertRotation = prompt) }
            }
        }
        lifecycleScope.launch {
            sessionEngine.state.collect { sessionState ->
                when (sessionState) {
                    SessionLifecycleState.STREAMING -> {
                        uiState.update { it.copy(launchingStream = null) }
                    }

                    SessionLifecycleState.FAILED -> {
                        if (uiState.value.screen == TvScreen.STREAMING) {
                            Log.w(
                                "CynthiaSession",
                                "WebRTC session transitioned to FAILED (launching=${uiState.value.launchingStream != null})"
                            )
                            streamLaunchJob?.cancel()
                            streamLaunchJob = null
                            setActiveOverlay(StreamOverlay.NONE)
                            uiState.update {
                                it.copy(
                                    screen = TvScreen.HUB,
                                    launchingStream = null,
                                )
                            }
                            postHubToast("WebRTC connection failed. Check host capture and retry.", isError = true)
                            refreshSelectedHost(userInitiated = false)
                        }
                    }

                    SessionLifecycleState.DISCONNECTED -> {
                        if (uiState.value.screen == TvScreen.STREAMING && uiState.value.launchingStream == null) {
                            Log.i("CynthiaSession", "WebRTC session ended (DISCONNECTED past grace window)")
                            setActiveOverlay(StreamOverlay.NONE)
                            uiState.update {
                                it.copy(
                                    screen = TvScreen.HUB,
                                    launchingStream = null,
                                )
                            }
                            postHubToast("Stream ended.")
                            refreshSelectedHost(userInitiated = false)
                        }
                    }

                    else -> Unit
                }
            }
        }
        lifecycleScope.launch {
            sessionEngine.telemetry.collect { snap ->
                uiState.update { it.copy(telemetry = snap) }
            }
        }
        lifecycleScope.launch {
            inputEngine.connectedDevices.collect { devices ->
                val label = devices.firstOrNull() ?: "Standard / Xbox"
                uiState.update { it.copy(connectedControllerLabel = label) }
            }
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val state = uiState.value
        val streaming = sessionEngine.state.value == SessionLifecycleState.STREAMING ||
            (state.isStreaming && state.launchingStream == null)
        if (streaming && state.activeOverlay == StreamOverlay.NONE && inputEngine.onKeyEvent(event)) {
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean {
        val state = uiState.value
        val streaming = sessionEngine.state.value == SessionLifecycleState.STREAMING ||
            (state.isStreaming && state.launchingStream == null)
        if (streaming && state.activeOverlay == StreamOverlay.NONE && inputEngine.onGenericMotionEvent(event)) {
            return true
        }
        return super.dispatchGenericMotionEvent(event)
    }

    override fun onDestroy() {
        cancelAddHostJobs()
        editHostTestJob?.cancel()
        refreshJob?.cancel()
        streamLaunchJob?.cancel()
        networkMonitor.stop()
        inputEngine.disconnectAll()
        sessionEngine.dispose()
        surfaceProvider.detachSurface()
        swapCoverLoader(null)
        super.onDestroy()
    }
}
