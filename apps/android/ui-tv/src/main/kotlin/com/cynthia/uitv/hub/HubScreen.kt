package com.cynthia.uitv.hub

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.Button
import androidx.tv.material3.ButtonDefaults
import androidx.tv.material3.Card
import androidx.tv.material3.CardDefaults
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.cynthia.core.api.RemoteApp
import com.cynthia.core.network.HostWatchdogStatus
import com.cynthia.core.security.CertRotationPrompt
import com.cynthia.uitv.media.CynthiaCoverImageLoader
import com.cynthia.uitv.state.AppLibraryPartitioner
import com.cynthia.uitv.state.CynthiaTvCallbacks
import com.cynthia.uitv.state.CynthiaTvUiState
import com.cynthia.uitv.state.HubAppUiItem
import com.cynthia.uitv.state.HubHostUiItem
import com.cynthia.uitv.state.HubToastNotice
import com.cynthia.uitv.theme.CynthiaFonts
import com.cynthia.uitv.theme.CynthiaIcon
import com.cynthia.uitv.theme.CynthiaMonochromeIcon
import com.cynthia.uitv.theme.CynthiaPalette
import com.cynthia.uitv.theme.cynthiaAmbientCanvas
import kotlinx.coroutines.delay

private enum class ModalOpener {
    NONE,
    HOST_PILL,
    ADD_HOST_BTN,
    REFRESH_BTN,
}

@OptIn(ExperimentalTvMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
fun CynthiaHubScreen(
    state: CynthiaTvUiState,
    callbacks: CynthiaTvCallbacks,
    coverLoader: CynthiaCoverImageLoader? = null,
) {
    val hasActiveModal = state.hasActiveHubModal
    var homeFocusZone by remember { mutableStateOf(HomeFocusZone.HOST_PILL) }
    var focusedApp by remember { mutableStateOf<RemoteApp?>(null) }
    var lastOpener by remember { mutableStateOf(ModalOpener.NONE) }
    var wasModalOpen by remember { mutableStateOf(false) }

    val hostPillRequester = remember { FocusRequester() }
    val addHostRequester = remember { FocusRequester() }
    val refreshRequester = remember { FocusRequester() }
    val settingsRequester = remember { FocusRequester() }
    val firstContentFocusRequester = remember { FocusRequester() }
    var initialAppsAutoFocused by remember { mutableStateOf(false) }

    val partitionedLibrary = remember(state.apps) {
        AppLibraryPartitioner.partition(state.apps)
    }
    val hasSyncedGames = partitionedLibrary.hasSyncedGames
    val utilities = partitionedLibrary.utilities
    val games = partitionedLibrary.games

    // Stable per-slot FocusRequesters for seamless vertical traversal:
    // Top Header <-> Quick-Launch Strip <-> Games Grid top row
    val utilityRequesters = remember(utilities.size) {
        List(utilities.size) { idx -> if (idx == 0) firstContentFocusRequester else FocusRequester() }
    }
    val topRowGameRequesters = remember(games.size, utilities.isEmpty()) {
        val count = minOf(5, games.size)
        List(count) { idx ->
            if (idx == 0 && utilities.isEmpty()) firstContentFocusRequester else FocusRequester()
        }
    }

    // Transient non-focusable feedback toast on Home (auto-hides non-persistent messages after 4.2s)
    var visibleToast by remember { mutableStateOf<HubToastNotice?>(null) }
    LaunchedEffect(state.toastNotice?.id) {
        val notice = state.toastNotice
        visibleToast = notice
        if (notice != null && !notice.persistent) {
            delay(4_200L)
            if (visibleToast?.id == notice.id) {
                visibleToast = null
            }
        }
    }

    // Auto-focus first content tile once apps finish loading on initial Home mount when no modal is open.
    LaunchedEffect(state.apps.isNotEmpty(), hasActiveModal, hasSyncedGames) {
        if (state.apps.isNotEmpty() && !hasActiveModal && !initialAppsAutoFocused) {
            withFrameNanos { }
            if (runCatching { firstContentFocusRequester.requestFocus() }.isSuccess) {
                initialAppsAutoFocused = true
            }
        }
    }

    // Restore focus cleanly to the opener control when any modal dismisses.
    LaunchedEffect(hasActiveModal) {
        if (wasModalOpen && !hasActiveModal) {
            val target = when (lastOpener) {
                ModalOpener.HOST_PILL -> if (state.selectedHost != null) hostPillRequester else addHostRequester
                ModalOpener.ADD_HOST_BTN -> addHostRequester
                ModalOpener.REFRESH_BTN -> refreshRequester
                ModalOpener.NONE -> if (state.apps.isNotEmpty()) firstContentFocusRequester else hostPillRequester
            }
            runCatching { target.requestFocus() }
            lastOpener = ModalOpener.NONE
        }
        wasModalOpen = hasActiveModal
    }

    // Keep focusedApp's running state in sync when apps refresh (e.g. after Quit App or resume).
    LaunchedEffect(state.apps) {
        val cur = focusedApp ?: return@LaunchedEffect
        val updated = state.apps.firstOrNull { it.app.id == cur.id }?.app
        if (updated != null) {
            focusedApp = updated
        }
    }

    val contextualHints = remember(
        state.screen,
        state.hasActiveHubModal,
        state.switchHostModalOpen,
        state.addHostModal.visible,
        state.hasRunningApp,
        state.hosts.size,
        state.selectedHost?.profile?.id,
        homeFocusZone,
        focusedApp?.id,
        focusedApp?.running,
    ) {
        ContextualHintResolver.resolve(
            state = state,
            homeFocusZone = homeFocusZone,
            focusedApp = focusedApp,
        )
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .cynthiaAmbientCanvas()
            .onPreviewKeyEvent { ev ->
                if (hasActiveModal || ev.type != KeyEventType.KeyDown || ev.nativeKeyEvent.repeatCount > 0) {
                    return@onPreviewKeyEvent false
                }
                val nativeCode = ev.nativeKeyEvent.keyCode
                when {
                    ev.key == Key.ButtonY || nativeCode == android.view.KeyEvent.KEYCODE_BUTTON_Y -> {
                        val hostId = state.selectedHost?.profile?.id ?: return@onPreviewKeyEvent false
                        lastOpener = ModalOpener.HOST_PILL
                        callbacks.onOpenHostMenu(hostId)
                        true
                    }

                    ev.key == Key.ButtonX || nativeCode == android.view.KeyEvent.KEYCODE_BUTTON_X -> {
                        if (homeFocusZone == HomeFocusZone.APP_TILE) {
                            if (state.hasRunningApp) {
                                callbacks.onQuitRunningHostAppFromHub()
                            }
                            true
                        } else {
                            callbacks.onRefreshHosts()
                            true
                        }
                    }

                    else -> false
                }
            },
    ) {
        // Background Home content — excluded from 2D D-pad focus search strictly while a modal is open.
        val headerDownModifier = Modifier
            .focusProperties {
                down = if (state.apps.isNotEmpty()) firstContentFocusRequester else FocusRequester.Default
            }
            .onPreviewKeyEvent { ev ->
                if (!hasActiveModal &&
                    ev.type == KeyEventType.KeyDown &&
                    ev.key == Key.DirectionDown &&
                    state.apps.isNotEmpty()
                ) {
                    runCatching { firstContentFocusRequester.requestFocus() }
                    true
                } else {
                    false
                }
            }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .then(
                    if (hasActiveModal) {
                        Modifier.focusProperties {
                            canFocus = false
                            enter = { FocusRequester.Cancel }
                        }
                    } else {
                        Modifier
                    }
                )
                .padding(start = 32.dp, end = 32.dp, top = 24.dp, bottom = 20.dp),
        ) {
            // Streamlined Single-Row Top Header Bar (Option B):
            // Top-Left: ONE single unified Console Host Pill (no brand pill, no Local LAN pill, no adjacent ⋯ button)
            // Top-Right: + Add Host, Refresh, Settings
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val activeHost = state.selectedHost
                if (activeHost != null) {
                    PrimaryHostSwitcherPill(
                        item = activeHost,
                        hasMultipleHosts = state.hosts.size > 1,
                        modifier = Modifier
                            .focusRequester(hostPillRequester)
                            .then(headerDownModifier)
                            .onFocusChanged {
                                if (it.isFocused) {
                                    homeFocusZone = HomeFocusZone.HOST_PILL
                                    focusedApp = null
                                }
                            },
                        onClick = {
                            lastOpener = ModalOpener.HOST_PILL
                            if (state.hosts.size > 1) {
                                callbacks.onOpenSwitchHost()
                            } else {
                                callbacks.onOpenHostMenu(activeHost.profile.id)
                            }
                        },
                    )
                } else {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(16.dp))
                            .background(CynthiaPalette.Surface)
                            .border(1.dp, CynthiaPalette.BorderSubtle, RoundedCornerShape(16.dp))
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            CynthiaMonochromeIcon(CynthiaIcon.MONITOR, size = 18.dp, tint = CynthiaPalette.Periwinkle)
                            Text(
                                text = "No Gaming PCs",
                                fontFamily = CynthiaFonts.Heading,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = CynthiaPalette.TextSecondary,
                            )
                        }
                    }
                }

                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OneUiPillActionButton(
                        label = "Add Host",
                        icon = CynthiaIcon.PLUS,
                        primary = state.hosts.isEmpty(),
                        modifier = Modifier
                            .focusRequester(addHostRequester)
                            .then(headerDownModifier)
                            .onFocusChanged {
                                if (it.isFocused) {
                                    homeFocusZone = HomeFocusZone.HEADER_ACTION
                                    focusedApp = null
                                }
                            },
                        onClick = {
                            lastOpener = ModalOpener.ADD_HOST_BTN
                            callbacks.onAddHost()
                        },
                    )
                    OneUiPillActionButton(
                        label = "Refresh",
                        icon = CynthiaIcon.REFRESH,
                        modifier = Modifier
                            .focusRequester(refreshRequester)
                            .then(headerDownModifier)
                            .onFocusChanged {
                                if (it.isFocused) {
                                    homeFocusZone = HomeFocusZone.HEADER_ACTION
                                    focusedApp = null
                                }
                            },
                        onClick = callbacks.onRefreshHosts,
                    )
                    OneUiPillActionButton(
                        label = "Settings",
                        icon = CynthiaIcon.SETTINGS,
                        modifier = Modifier
                            .focusRequester(settingsRequester)
                            .then(headerDownModifier)
                            .onFocusChanged {
                                if (it.isFocused) {
                                    homeFocusZone = HomeFocusZone.HEADER_ACTION
                                    focusedApp = null
                                }
                            },
                        onClick = callbacks.onOpenSettings,
                    )
                }
            }

            Spacer(modifier = Modifier.height(28.dp))

            // Remote Host Watchdog Banner (shown only when Bridge is up / host unreachable)
            val watchdog = state.selectedHost?.watchdogStatus
            if (watchdog is HostWatchdogStatus.BridgeUpVibepolloDown ||
                watchdog is HostWatchdogStatus.HostAsleepOrUnreachable
            ) {
                Box(modifier = Modifier.padding(horizontal = 16.dp)) {
                    WatchdogStatusBanner(status = watchdog, onRetry = callbacks.onRefreshHosts)
                }
                Spacer(modifier = Modifier.height(14.dp))
            }

            if (state.apps.isEmpty()) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(top = 8.dp, bottom = 74.dp, start = 16.dp, end = 16.dp)
                        .clip(RoundedCornerShape(20.dp))
                        .background(CynthiaPalette.Surface)
                        .border(1.dp, CynthiaPalette.BorderSubtle, RoundedCornerShape(20.dp)),
                    contentAlignment = Alignment.Center,
                ) {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        CynthiaMonochromeIcon(CynthiaIcon.GAMEPAD, size = 36.dp, tint = CynthiaPalette.Periwinkle)
                        Text(
                            text = if (state.hosts.isEmpty()) "No Gaming PCs Added" else "No Applications Loaded",
                            style = MaterialTheme.typography.titleMedium,
                            color = CynthiaPalette.TextPrimary,
                        )
                        Text(
                            text = if (state.hosts.isEmpty()) {
                                "Add a LAN or Tailscale (100.x.y.z) Vibepollo host to launch 4K60 HDR10 streams directly on :47990."
                            } else {
                                "Select Refresh to reload applications from ${state.selectedHost?.profile?.name ?: "your host"}."
                            },
                            style = MaterialTheme.typography.bodyMedium,
                            color = CynthiaPalette.TextSecondary,
                        )
                        Spacer(modifier = Modifier.height(6.dp))
                        if (state.hosts.isEmpty()) {
                            OneUiPillActionButton(
                                label = "Add Your First Host",
                                icon = CynthiaIcon.PLUS,
                                primary = true,
                                onClick = {
                                    lastOpener = ModalOpener.ADD_HOST_BTN
                                    callbacks.onAddHost()
                                },
                            )
                        } else {
                            OneUiPillActionButton(
                                label = "Refresh Applications",
                                icon = CynthiaIcon.REFRESH,
                                primary = true,
                                onClick = callbacks.onRefreshHosts,
                            )
                        }
                    }
                }
            } else if (!hasSyncedGames) {
                // Utilities & Launchers ONLY: single clean 5-column poster shelf with NO "Applications" heading
                val topRowUpTarget = if (state.selectedHost != null) hostPillRequester else refreshRequester
                LazyVerticalGrid(
                    columns = GridCells.Fixed(5),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                    contentPadding = PaddingValues(top = 14.dp, bottom = 88.dp, start = 16.dp, end = 16.dp),
                    modifier = Modifier.fillMaxSize(),
                ) {
                    itemsIndexed(utilities, key = { _, item -> item.app.id }) { index, appItem ->
                        val upTargetForCol = when {
                            index >= 5 -> null
                            index == 4 -> settingsRequester
                            index == 3 -> addHostRequester
                            index == 2 -> refreshRequester
                            else -> topRowUpTarget
                        }
                        AppPosterCard(
                            item = appItem,
                            coverLoader = coverLoader,
                            modifier = Modifier
                                .then(
                                    if (index == 0) {
                                        Modifier.focusRequester(firstContentFocusRequester)
                                    } else {
                                        Modifier
                                    }
                                )
                                .then(
                                    if (upTargetForCol != null) {
                                        Modifier
                                            .focusProperties { up = upTargetForCol }
                                            .onPreviewKeyEvent { ev ->
                                                if (!hasActiveModal &&
                                                    ev.type == KeyEventType.KeyDown &&
                                                    ev.key == Key.DirectionUp
                                                ) {
                                                    runCatching { upTargetForCol.requestFocus() }
                                                    true
                                                } else {
                                                    false
                                                }
                                            }
                                    } else {
                                        Modifier
                                    }
                                ),
                            onFocused = {
                                homeFocusZone = HomeFocusZone.APP_TILE
                                focusedApp = appItem.app
                            },
                            onClick = { callbacks.onLaunchApp(appItem.app) },
                        )
                    }
                }
            } else {
                // Adaptive Two-Tier Home Layout (Synced Games Present):
                // 1) Top Quick-Launch Strip (no section label, compact 68.dp landscape cards)
                // 2) "Games" 5-column 2:3 poster grid below with bottom = 88.dp clearance
                val topRowUpTarget = if (state.selectedHost != null) hostPillRequester else refreshRequester
                LazyVerticalGrid(
                    columns = GridCells.Fixed(5),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                    contentPadding = PaddingValues(top = 8.dp, bottom = 88.dp, start = 16.dp, end = 16.dp),
                    modifier = Modifier.fillMaxSize(),
                ) {
                    if (utilities.isNotEmpty()) {
                        item(key = "quick-launch-strip", span = { GridItemSpan(maxLineSpan) }) {
                            LazyRow(
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                contentPadding = PaddingValues(horizontal = 4.dp, vertical = 6.dp),
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                itemsIndexed(utilities, key = { _, item -> "util-${item.app.id}" }) { utilIdx, utilItem ->
                                    val upTarget = when (utilIdx) {
                                        0, 1 -> topRowUpTarget
                                        2 -> refreshRequester
                                        3 -> addHostRequester
                                        else -> settingsRequester
                                    }
                                    val downGameTarget = topRowGameRequesters.getOrNull(
                                        utilIdx.coerceAtMost(topRowGameRequesters.lastIndex)
                                    )
                                    val slotRequester = utilityRequesters.getOrNull(utilIdx)
                                    QuickLaunchUtilityCard(
                                        item = utilItem,
                                        modifier = Modifier
                                            .then(
                                                if (slotRequester != null) {
                                                    Modifier.focusRequester(slotRequester)
                                                } else {
                                                    Modifier
                                                }
                                            )
                                            .focusProperties {
                                                up = upTarget
                                                if (downGameTarget != null) {
                                                    down = downGameTarget
                                                }
                                            }
                                            .onPreviewKeyEvent { ev ->
                                                if (hasActiveModal || ev.type != KeyEventType.KeyDown) {
                                                    return@onPreviewKeyEvent false
                                                }
                                                when (ev.key) {
                                                    Key.DirectionUp -> {
                                                        runCatching { upTarget.requestFocus() }
                                                        true
                                                    }

                                                    Key.DirectionDown -> {
                                                        if (downGameTarget != null) {
                                                            runCatching { downGameTarget.requestFocus() }
                                                            true
                                                        } else {
                                                            false
                                                        }
                                                    }

                                                    else -> false
                                                }
                                            },
                                        onFocused = {
                                            homeFocusZone = HomeFocusZone.APP_TILE
                                            focusedApp = utilItem.app
                                        },
                                        onClick = { callbacks.onLaunchApp(utilItem.app) },
                                    )
                                }
                            }
                        }
                    }

                    item(key = "games-heading", span = { GridItemSpan(maxLineSpan) }) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = if (utilities.isNotEmpty()) 10.dp else 4.dp, bottom = 2.dp),
                            horizontalArrangement = Arrangement.Start,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = "Games",
                                style = MaterialTheme.typography.titleLarge,
                                fontWeight = FontWeight.Bold,
                                color = CynthiaPalette.TextPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }

                    itemsIndexed(games, key = { _, item -> item.app.id }) { gameIdx, gameItem ->
                        val isTopGameRow = gameIdx < 5
                        val topRowRequester = if (isTopGameRow) topRowGameRequesters.getOrNull(gameIdx) else null
                        val upTarget = if (isTopGameRow) {
                            if (utilityRequesters.isNotEmpty()) {
                                utilityRequesters[gameIdx.coerceAtMost(utilityRequesters.lastIndex)]
                            } else {
                                when (gameIdx) {
                                    4 -> settingsRequester
                                    3 -> addHostRequester
                                    2 -> refreshRequester
                                    else -> topRowUpTarget
                                }
                            }
                        } else {
                            null
                        }

                        AppPosterCard(
                            item = gameItem,
                            coverLoader = coverLoader,
                            modifier = Modifier
                                .then(
                                    if (topRowRequester != null) {
                                        Modifier.focusRequester(topRowRequester)
                                    } else {
                                        Modifier
                                    }
                                )
                                .then(
                                    if (upTarget != null) {
                                        Modifier
                                            .focusProperties { up = upTarget }
                                            .onPreviewKeyEvent { ev ->
                                                if (!hasActiveModal &&
                                                    ev.type == KeyEventType.KeyDown &&
                                                    ev.key == Key.DirectionUp
                                                ) {
                                                    runCatching { upTarget.requestFocus() }
                                                    true
                                                } else {
                                                    false
                                                }
                                            }
                                    } else {
                                        Modifier
                                    }
                                ),
                            onFocused = {
                                homeFocusZone = HomeFocusZone.APP_TILE
                                focusedApp = gameItem.app
                            },
                            onClick = { callbacks.onLaunchApp(gameItem.app) },
                        )
                    }
                }
            }
        }

        // Modal overlays (strictly focus-trapped above the disabled background tree)
        if (state.switchHostModalOpen && state.hosts.isNotEmpty()) {
            SwitchHostModal(
                hosts = state.hosts,
                selectedHostId = state.selectedHost?.profile?.id,
                callbacks = callbacks,
            )
        }

        state.hostMenuTarget?.let { targetHost ->
            HostMenuModal(
                host = targetHost,
                callbacks = callbacks,
            )
        }

        if (state.editHostModal.visible) {
            EditHostModal(
                modal = state.editHostModal,
                callbacks = callbacks,
            )
        }

        if (state.addHostModal.visible) {
            AddHostModal(
                modal = state.addHostModal,
                callbacks = callbacks,
            )
        }

        state.sessionConflict?.let { conflict ->
            SessionConflictModal(
                appTitle = conflict.app.title,
                serverError = conflict.serverError,
                onForceLaunch = callbacks.onForceLaunchConflict,
                onCancel = callbacks.onDismissConflict,
            )
        }

        state.pendingCertRotation?.let { prompt ->
            CertRotationModal(
                prompt = prompt,
                onApprove = { callbacks.onApproveCertRotation(prompt) },
                onReject = { callbacks.onRejectCertRotation(prompt.hostKey) },
            )
        }

        // Non-focusable transient status toast (bottom-left so it never collides with contextual pill bar)
        visibleToast?.let { toast ->
            HubFeedbackToastPill(
                notice = toast,
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(start = 48.dp, bottom = 20.dp),
            )
        }

        // Persistent Bottom-Right Contextual Action Pill Bar (rendered ABOVE modal scrims for crisp readability)
        ContextualActionPillBar(
            hints = contextualHints,
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(end = 36.dp, bottom = 20.dp),
        )
    }
}

/**
 * Compact horizontal Quick-Launch card (`68.dp` height) for system utilities & launchers
 * (`Desktop`, `Playnite`, `Steam Big Picture`, `Remote Monitor`, `Remote Input`) rendered
 * above the `Games` poster grid when synced games are present.
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun QuickLaunchUtilityCard(
    item: HubAppUiItem,
    modifier: Modifier = Modifier,
    onFocused: () -> Unit,
    onClick: () -> Unit,
) {
    val capTag = item.footerCapabilityTag?.takeUnless { it == "RESUME" }
    val titleLower = item.app.title.trim().lowercase()
    val icon = when {
        item.app.remoteSession.equals("input", ignoreCase = true) -> CynthiaIcon.MOUSE
        item.app.remoteSession.equals("monitor", ignoreCase = true) -> CynthiaIcon.MONITOR
        titleLower.contains("desktop") -> CynthiaIcon.MONITOR
        titleLower.contains("playnite") -> CynthiaIcon.LAYERS
        else -> CynthiaIcon.GAMEPAD
    }

    Card(
        onClick = onClick,
        modifier = modifier
            .height(66.dp)
            .widthIn(min = 148.dp, max = 212.dp)
            .onFocusChanged { if (it.isFocused) onFocused() },
        shape = CardDefaults.shape(RoundedCornerShape(16.dp)),
        colors = CardDefaults.colors(
            containerColor = CynthiaPalette.Surface,
            focusedContainerColor = CynthiaPalette.SurfaceHover,
        ),
        border = CardDefaults.border(
            border = Border(
                BorderStroke(
                    1.dp,
                    if (item.app.running) CynthiaPalette.Green.copy(alpha = 0.45f) else CynthiaPalette.BorderSubtle
                )
            ),
            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
        ),
        glow = CardDefaults.glow(focusedGlow = CynthiaPalette.FocusGlow),
        scale = CardDefaults.scale(focusedScale = 1.03f),
    ) {
        Row(
            modifier = Modifier
                .fillMaxSize()
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(38.dp)
                    .clip(RoundedCornerShape(11.dp))
                    .background(
                        if (item.app.running) {
                            CynthiaPalette.OnlineBg
                        } else {
                            CynthiaPalette.SurfaceHover
                        }
                    )
                    .border(
                        1.dp,
                        if (item.app.running) CynthiaPalette.Green.copy(alpha = 0.40f) else CynthiaPalette.BorderSubtle,
                        RoundedCornerShape(11.dp),
                    ),
                contentAlignment = Alignment.Center,
            ) {
                CynthiaMonochromeIcon(
                    icon = icon,
                    size = 19.dp,
                    tint = if (item.app.running) CynthiaPalette.OnlineText else CynthiaPalette.Periwinkle,
                )
            }

            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Text(
                    text = item.app.title,
                    fontFamily = CynthiaFonts.Heading,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = CynthiaPalette.TextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (item.app.running) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(6.dp)
                                .clip(CircleShape)
                                .background(CynthiaPalette.Green),
                        )
                        Text(
                            text = "Running",
                            fontFamily = CynthiaFonts.Accent,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = 0.4.sp,
                            color = CynthiaPalette.OnlineText,
                            maxLines = 1,
                        )
                    }
                } else if (!capTag.isNullOrBlank()) {
                    Text(
                        text = capTag,
                        fontFamily = CynthiaFonts.Accent,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 0.7.sp,
                        color = CynthiaPalette.Periwinkle,
                        maxLines = 1,
                    )
                }
            }
        }
    }
}

@Composable
private fun HubFeedbackToastPill(
    notice: HubToastNotice,
    modifier: Modifier = Modifier,
) {
    val bg = if (notice.isError) CynthiaPalette.DangerBg else CynthiaPalette.SurfaceOverlay
    val borderColor = if (notice.isError) CynthiaPalette.DangerBorder else CynthiaPalette.BorderStrong
    val textColor = if (notice.isError) CynthiaPalette.Danger else CynthiaPalette.TextPrimary
    val dotColor = if (notice.isError) CynthiaPalette.Danger else CynthiaPalette.Periwinkle

    Row(
        modifier = modifier
            .focusProperties { canFocus = false }
            .widthIn(max = 520.dp)
            .clip(RoundedCornerShape(999.dp))
            .background(bg)
            .border(1.dp, borderColor, RoundedCornerShape(999.dp))
            .padding(horizontal = 16.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Box(
            modifier = Modifier
                .size(7.dp)
                .clip(CircleShape)
                .background(dotColor),
        )
        Text(
            text = notice.message,
            fontFamily = CynthiaFonts.Body,
            fontSize = 13.sp,
            fontWeight = FontWeight.Medium,
            color = textColor,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * Single unified Console Host Pill (Option B) for the top-left of the Home header:
 * - `#131830` surface, `1.dp` `rgba(169, 184, 255, 0.14)` subtle periwinkle border unfocused,
 *   single clean `2.dp` `#EEF1FA` focus border + periwinkle glow when focused (zero nested borders).
 * - `36.dp` Monitor icon badge + `Outfit` hostname + `#22C55E`/`#FDE047`/`#7E88B0` status dot
 *   and `Space Grotesk` transport subtitle (`Direct :47990 LAN` / `Tailscale :47990` / `Offline`).
 * - Integrated subtle `1.85.dp`-stroke downward chevron (`▾` in `#A9B8FF`) inside right padding ONLY
 *   when `hasMultipleHosts == true` (omitted when only 1 host is saved).
 */
@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun PrimaryHostSwitcherPill(
    item: HubHostUiItem,
    hasMultipleHosts: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val (dotColor, subtitle) = hostStatusIndicator(item)

    Card(
        onClick = onClick,
        modifier = modifier,
        shape = CardDefaults.shape(RoundedCornerShape(16.dp)),
        colors = CardDefaults.colors(
            containerColor = CynthiaPalette.Surface,
            focusedContainerColor = CynthiaPalette.SurfaceHover,
        ),
        border = CardDefaults.border(
            border = Border(BorderStroke(1.dp, CynthiaPalette.BorderSubtle)),
            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
        ),
        glow = CardDefaults.glow(focusedGlow = CynthiaPalette.FocusGlow),
        scale = CardDefaults.scale(focusedScale = 1.03f),
    ) {
        Row(
            modifier = Modifier.padding(
                start = 12.dp,
                end = if (hasMultipleHosts) 14.dp else 16.dp,
                top = 8.dp,
                bottom = 8.dp,
            ),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(11.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(36.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(
                        Brush.linearGradient(
                            colors = listOf(CynthiaPalette.AccentHover, CynthiaPalette.Accent)
                        )
                    ),
                contentAlignment = Alignment.Center,
            ) {
                CynthiaMonochromeIcon(
                    icon = CynthiaIcon.MONITOR,
                    size = 18.dp,
                    tint = CynthiaPalette.TextPrimary,
                )
            }

            Column(
                modifier = Modifier.widthIn(min = 126.dp, max = 228.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text(
                    text = item.profile.name,
                    fontFamily = CynthiaFonts.Heading,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    color = CynthiaPalette.TextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(7.dp)
                            .clip(CircleShape)
                            .background(dotColor),
                    )
                    Text(
                        text = subtitle,
                        fontFamily = CynthiaFonts.Accent,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = CynthiaPalette.TextSecondary,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }

            if (hasMultipleHosts) {
                CynthiaMonochromeIcon(
                    icon = CynthiaIcon.CHEVRON_DOWN,
                    size = 16.dp,
                    tint = CynthiaPalette.Periwinkle,
                    strokeWidth = 1.85.dp,
                )
            }
        }
    }
}

@OptIn(ExperimentalTvMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
private fun SessionConflictModal(
    appTitle: String,
    serverError: String,
    onForceLaunch: () -> Unit,
    onCancel: () -> Unit,
) {
    val forceRequester = remember { FocusRequester() }
    LaunchedEffect(appTitle) {
        runCatching { forceRequester.requestFocus() }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CynthiaPalette.BgCanvas.copy(alpha = 0.84f))
            .consumeModalBackdropPointer()
            .onPreviewKeyEvent { ev ->
                if (ev.type == KeyEventType.KeyDown &&
                    (ev.key == Key.Back || ev.key == Key.Escape || ev.key == Key.ButtonB)
                ) {
                    onCancel()
                    true
                } else {
                    false
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(580.dp)
                .clip(RoundedCornerShape(24.dp))
                .background(CynthiaPalette.SurfaceOverlay)
                .border(1.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(24.dp))
                .focusGroup()
                .focusProperties { exit = { FocusRequester.Cancel } }
                .padding(26.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = "Active Session Conflict",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                color = CynthiaPalette.TextPrimary,
            )
            Text(
                text = "Another streaming session is active on this host. Close it to launch $appTitle?",
                style = MaterialTheme.typography.bodyMedium,
                color = CynthiaPalette.TextSecondary,
            )
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(CynthiaPalette.DangerBg)
                    .border(1.dp, CynthiaPalette.DangerBorder, RoundedCornerShape(14.dp))
                    .padding(14.dp),
            ) {
                Text(
                    text = serverError,
                    fontSize = 12.sp,
                    color = CynthiaPalette.Danger,
                )
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OneUiPillActionButton(label = "Cancel", icon = CynthiaIcon.CLOSE, onClick = onCancel)
                    OneUiPillActionButton(
                        label = "Force Quit & Launch",
                        icon = CynthiaIcon.POWER,
                        danger = true,
                        modifier = Modifier.focusRequester(forceRequester),
                        onClick = onForceLaunch,
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun AppPosterCard(
    item: HubAppUiItem,
    coverLoader: CynthiaCoverImageLoader?,
    modifier: Modifier = Modifier,
    onFocused: () -> Unit,
    onClick: () -> Unit,
) {
    val capTag = item.footerCapabilityTag

    Card(
        onClick = onClick,
        shape = CardDefaults.shape(RoundedCornerShape(16.dp)),
        colors = CardDefaults.colors(
            containerColor = CynthiaPalette.Surface,
            focusedContainerColor = CynthiaPalette.SurfaceHover,
        ),
        border = CardDefaults.border(
            border = Border(BorderStroke(1.dp, CynthiaPalette.BorderSubtle)),
            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
        ),
        glow = CardDefaults.glow(focusedGlow = CynthiaPalette.FocusGlow),
        scale = CardDefaults.scale(focusedScale = 1.03f),
        modifier = modifier
            .fillMaxWidth()
            .aspectRatio(0.72f)
            .onFocusChanged { if (it.isFocused) onFocused() },
    ) {
        Box(modifier = Modifier.fillMaxSize()) {
            if (!item.coverUrl.isNullOrBlank() && coverLoader != null) {
                AsyncImage(
                    model = coverLoader.buildPosterRequest(item.coverUrl),
                    imageLoader = coverLoader.imageLoader,
                    contentDescription = item.app.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            } else {
                val fallbackIcon = when {
                    item.app.remoteSession.equals("input", ignoreCase = true) -> CynthiaIcon.MOUSE
                    item.app.remoteSession.equals("monitor", ignoreCase = true) || item.app.virtualDisplay -> CynthiaIcon.MONITOR
                    item.app.title.contains("desktop", ignoreCase = true) -> CynthiaIcon.MONITOR
                    else -> CynthiaIcon.GAMEPAD
                }
                // Cynthia celestial satin fallback gradient (#0D1021 / #192044 / #312A6E / #7C6AE6)
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.linearGradient(
                                colorStops = arrayOf(
                                    0.0f to CynthiaPalette.Accent.copy(alpha = 0.42f),
                                    0.30f to Color(0xFF312A6E),
                                    0.68f to Color(0xFF192044),
                                    1.0f to CynthiaPalette.BgCanvas,
                                )
                            )
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    CynthiaMonochromeIcon(fallbackIcon, size = 34.dp, tint = CynthiaPalette.Periwinkle)
                }
            }

            if (item.app.running) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(8.dp),
                ) {
                    StatusPill(
                        label = "Running",
                        accentColor = CynthiaPalette.Green,
                        showDot = true,
                    )
                }
            }

            // Footer matching packages/client-ui `.app-card-footer` with title + Space Grotesk uppercase micro-tag
            Row(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .background(CynthiaPalette.BgSurfaceDeep.copy(alpha = 0.94f))
                    .padding(horizontal = 10.dp, vertical = 9.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = item.app.title,
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = CynthiaPalette.TextPrimary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (!capTag.isNullOrBlank()) {
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = capTag,
                        fontSize = 10.sp,
                        fontFamily = CynthiaFonts.Accent,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 0.6.sp,
                        color = if (item.app.running && capTag == "RESUME") {
                            CynthiaPalette.OnlineText
                        } else {
                            CynthiaPalette.Periwinkle
                        },
                        maxLines = 1,
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
private fun WatchdogStatusBanner(
    status: HostWatchdogStatus,
    onRetry: () -> Unit,
) {
    val title = when (status) {
        is HostWatchdogStatus.BridgeUpVibepolloDown -> "Bridge Online — Waiting for Vibepollo (:47990)"
        else -> "Host Asleep or Unreachable (Wake-on-LAN Candidate)"
    }
    val detail = when (status) {
        is HostWatchdogStatus.BridgeUpVibepolloDown -> status.reason
        is HostWatchdogStatus.HostAsleepOrUnreachable -> status.detail
        else -> ""
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(CynthiaPalette.Surface)
            .border(1.dp, CynthiaPalette.Warning.copy(alpha = 0.36f), RoundedCornerShape(16.dp))
            .padding(horizontal = 18.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.Bold,
                color = CynthiaPalette.TextPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = detail,
                style = MaterialTheme.typography.bodySmall,
                color = CynthiaPalette.TextSecondary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Spacer(modifier = Modifier.width(12.dp))
        OneUiPillActionButton(label = "Retry", icon = CynthiaIcon.REFRESH, primary = true, onClick = onRetry)
    }
}

@OptIn(ExperimentalTvMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
private fun CertRotationModal(
    prompt: CertRotationPrompt,
    onApprove: () -> Unit,
    onReject: () -> Unit,
) {
    val trustRequester = remember { FocusRequester() }
    LaunchedEffect(prompt.hostKey) {
        runCatching { trustRequester.requestFocus() }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CynthiaPalette.BgCanvas.copy(alpha = 0.84f))
            .consumeModalBackdropPointer()
            .onPreviewKeyEvent { ev ->
                if (ev.type == KeyEventType.KeyDown &&
                    (ev.key == Key.Back || ev.key == Key.Escape || ev.key == Key.ButtonB)
                ) {
                    onReject()
                    true
                } else {
                    false
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .width(560.dp)
                .clip(RoundedCornerShape(22.dp))
                .background(CynthiaPalette.SurfaceOverlay)
                .border(1.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(22.dp))
                .focusGroup()
                .focusProperties { exit = { FocusRequester.Cancel } }
                .padding(26.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                CynthiaMonochromeIcon(CynthiaIcon.SHIELD, size = 24.dp, tint = CynthiaPalette.Danger)
                Text(
                    text = "Host Certificate Changed (${prompt.hostKey})",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    color = CynthiaPalette.TextPrimary,
                )
            }
            Text(
                text = "Expected SHA-256: ${prompt.expectedFormattedSha256}",
                fontFamily = CynthiaFonts.Accent,
                fontSize = 12.sp,
                color = CynthiaPalette.TextSecondary,
            )
            Text(
                text = "Presented SHA-256: ${prompt.presented.formattedSha256}",
                fontFamily = CynthiaFonts.Accent,
                fontSize = 12.sp,
                color = CynthiaPalette.TextPrimary,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OneUiPillActionButton(label = "Cancel", icon = CynthiaIcon.CLOSE, onClick = onReject)
                OneUiPillActionButton(
                    label = "Trust New Cert",
                    icon = CynthiaIcon.SHIELD,
                    primary = true,
                    modifier = Modifier.focusRequester(trustRequester),
                    onClick = onApprove,
                )
            }
        }
    }
}

@Composable
internal fun StatusPill(
    label: String,
    accentColor: Color,
    showDot: Boolean = false,
) {
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(accentColor.copy(alpha = 0.16f))
            .border(1.dp, accentColor.copy(alpha = 0.34f), RoundedCornerShape(999.dp))
            .padding(horizontal = 10.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        if (showDot) {
            Box(
                modifier = Modifier
                    .size(6.dp)
                    .clip(CircleShape)
                    .background(accentColor),
            )
        }
        Text(
            text = label,
            fontFamily = CynthiaFonts.Body,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            color = if (accentColor == CynthiaPalette.Green) CynthiaPalette.OnlineText else CynthiaPalette.TextPrimary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
internal fun OneUiPillActionButton(
    label: String,
    icon: CynthiaIcon,
    modifier: Modifier = Modifier,
    primary: Boolean = false,
    danger: Boolean = false,
    onClick: () -> Unit,
) {
    val bg = when {
        danger -> CynthiaPalette.DangerBg
        primary -> CynthiaPalette.Accent
        else -> CynthiaPalette.Surface
    }
    val fg = if (danger) CynthiaPalette.Danger else CynthiaPalette.TextPrimary
    val unfocusedBorder = when {
        danger -> Border(BorderStroke(1.dp, CynthiaPalette.DangerBorder))
        primary -> Border(BorderStroke(1.dp, CynthiaPalette.AccentHover.copy(alpha = 0.45f)))
        else -> Border(BorderStroke(1.dp, CynthiaPalette.BorderSubtle))
    }
    Button(
        onClick = onClick,
        modifier = modifier,
        shape = ButtonDefaults.shape(RoundedCornerShape(999.dp)),
        colors = ButtonDefaults.colors(
            containerColor = bg,
            focusedContainerColor = if (danger) CynthiaPalette.DangerActive else CynthiaPalette.AccentHover,
            contentColor = fg,
            focusedContentColor = CynthiaPalette.TextPrimary,
        ),
        border = ButtonDefaults.border(
            border = unfocusedBorder,
            focusedBorder = Border(BorderStroke(2.dp, CynthiaPalette.FocusRing)),
        ),
        glow = ButtonDefaults.glow(focusedGlow = CynthiaPalette.FocusGlow),
        scale = ButtonDefaults.scale(focusedScale = 1.03f),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            CynthiaMonochromeIcon(icon, size = 18.dp, tint = CynthiaPalette.TextPrimary)
            Text(
                text = label,
                fontFamily = CynthiaFonts.Body,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
