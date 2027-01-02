package com.cynthia.uitv

import com.cynthia.core.api.RemoteApp
import com.cynthia.core.model.HostProfile
import com.cynthia.core.model.StreamProfileType
import com.cynthia.core.network.HostConnectionRoute
import com.cynthia.uitv.hub.ContextualHintResolver
import com.cynthia.uitv.hub.HomeFocusZone
import com.cynthia.uitv.state.AddHostModalState
import com.cynthia.uitv.state.AppLibraryPartitioner
import com.cynthia.uitv.state.BitrateStepCatalog
import com.cynthia.uitv.state.CynthiaTvUiState
import com.cynthia.uitv.state.HubAppUiItem
import com.cynthia.uitv.state.HubHostUiItem
import com.cynthia.uitv.state.LaunchingStreamState
import com.cynthia.uitv.state.PcShortcutCatalog
import com.cynthia.uitv.state.RadialMenuGeometry
import com.cynthia.uitv.state.StreamOverlay
import com.cynthia.uitv.state.TvScreen
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.sin

class UiTvStateAndRadialGeometryTest {

    @Test
    fun radialMenuGeometryMapsAll4WedgesAnd2WedgeSubRingWithDeadzone() {
        // Inside 0.35 deadzone returns -1
        assertEquals(-1, RadialMenuGeometry.selectSectorFromVector(0.1f, 0.2f, 4))

        // 4-wedge ring: 0=Top, 1=Right, 2=Bottom, 3=Left
        assertEquals(0, RadialMenuGeometry.selectSectorFromVector(0.0f, -0.9f, 4))
        assertEquals(1, RadialMenuGeometry.selectSectorFromVector(0.9f, 0.0f, 4))
        assertEquals(2, RadialMenuGeometry.selectSectorFromVector(0.0f, 0.9f, 4))
        assertEquals(3, RadialMenuGeometry.selectSectorFromVector(-0.9f, 0.0f, 4))

        // 2-wedge Disconnect/Quit sub-ring: 0=Top, 1=Bottom
        assertEquals(0, RadialMenuGeometry.selectSectorFromVector(0.0f, -0.8f, 2))
        assertEquals(1, RadialMenuGeometry.selectSectorFromVector(0.0f, 0.8f, 2))
    }

    @Test
    fun pcShortcutCatalogAndBitrateStepsMatchCynthiaContracts() {
        assertEquals(8, PcShortcutCatalog.WINDOWS_SHORTCUTS.size)
        val altF4 = PcShortcutCatalog.WINDOWS_SHORTCUTS.first { it.id == "alt-f4" }
        assertTrue(altF4.danger)
        assertEquals(listOf("AltLeft", "F4"), altF4.domCodes)

        val gige = BitrateStepCatalog.stepsFor(StreamProfileType.LOCAL_GIGE)
        assertEquals(150_000, gige.last())

        val wan = BitrateStepCatalog.stepsFor(StreamProfileType.REMOTE_TAILSCALE_WAN)
        assertEquals(25_000, wan.first())
        assertEquals(55_000, wan.last())

        val streamingState = CynthiaTvUiState(screen = TvScreen.STREAMING, activeOverlay = StreamOverlay.NONE)
        assertTrue(streamingState.isStreaming)
        assertFalse(streamingState.activeOverlay != StreamOverlay.NONE)
    }

    @Test
    fun radialWedgeAnglesMaintainParallelConstantLinearGapWidth() {
        val rInner = 76f
        val rOuter = 162f
        val gapPx = 6f

        val wedges4 = RadialMenuGeometry.computeParallelWedgeAngles(rInner, rOuter, gapPx, 4)
        assertEquals(4, wedges4.size)
        for (wedge in wedges4) {
            val thetaInnerDeg = (90f - wedge.innerSweepDeg) / 2f
            val thetaOuterDeg = (90f - wedge.outerSweepDeg) / 2f
            // Constant linear gap => rInner * sin(thetaInner) == rOuter * sin(thetaOuter) == gapPx / 2
            val halfGapInner = rInner * sin(Math.toRadians(thetaInnerDeg.toDouble())).toFloat()
            val halfGapOuter = rOuter * sin(Math.toRadians(thetaOuterDeg.toDouble())).toFloat()
            assertEquals(gapPx / 2f, halfGapInner, 0.02f)
            assertEquals(gapPx / 2f, halfGapOuter, 0.02f)
            // Inner angular offset must be larger than outer angular offset so divider walls stay parallel
            assertTrue(thetaInnerDeg > thetaOuterDeg)
        }

        val wedges2 = RadialMenuGeometry.computeParallelWedgeAngles(rInner, rOuter, gapPx, 2)
        assertEquals(2, wedges2.size)
        assertEquals(-90f, wedges2[0].midDeg, 0.01f)
        assertEquals(90f, wedges2[1].midDeg, 0.01f)
    }

    @Test
    fun resolvedControllerProfileFallsBackToStandardXboxWhenBlank() {
        val blank = CynthiaTvUiState(connectedControllerLabel = "   ")
        assertEquals("Standard / Xbox", blank.resolvedControllerProfileLabel)

        val razer = CynthiaTvUiState(connectedControllerLabel = "Razer Wolverine V3 Pro 8K")
        assertEquals("Razer Wolverine V3 Pro 8K", razer.resolvedControllerProfileLabel)
    }

    @Test
    fun appCapabilityBadgeResolvesRemoteSessionVirtualDisplayAndResumeTags() {
        val inputApp = RemoteApp(id = "1", uuid = "u1", index = 0, title = "Remote Input", remoteSession = "input")
        assertEquals("INPUT", HubAppUiItem.resolveAppCapabilityTag(inputApp))

        val monitorApp = RemoteApp(id = "2", uuid = "u2", index = 1, title = "Remote Monitor", remoteSession = "monitor", virtualDisplay = true)
        assertEquals("MONITOR", HubAppUiItem.resolveAppCapabilityTag(monitorApp))

        // Standard apps with virtualDisplay=true (e.g. Playnite, Steam Big Picture) must NOT display MONITOR badge
        val playnite = RemoteApp(id = "5", uuid = "u5", index = 4, title = "Playnite", remoteSession = "", virtualDisplay = true)
        assertNull(HubAppUiItem.resolveAppCapabilityTag(playnite))

        val runningGame = RemoteApp(id = "3", uuid = "u3", index = 2, title = "Steam Big Picture", virtualDisplay = true, running = true)
        assertEquals("RESUME", HubAppUiItem.resolveAppCapabilityTag(runningGame))

        val idleDesktop = RemoteApp(id = "4", uuid = "u4", index = 3, title = "Desktop", running = false)
        assertNull(HubAppUiItem.resolveAppCapabilityTag(idleDesktop))
    }

    @Test
    fun contextualHintResolverMatchesHomeModalSettingsAndStreamingContexts() {
        val host = HubHostUiItem(
            profile = HostProfile(id = "h1", name = "ejferg-desktop", hostAddress = "10.0.0.40"),
            route = HostConnectionRoute.DIRECT_LAN,
        )
        val idleApp = RemoteApp(id = "1", uuid = "u1", index = 0, title = "Desktop", running = false)
        val runningApp = RemoteApp(id = "2", uuid = "u2", index = 1, title = "Steam Big Picture", running = true)

        // Home: App tile focused (no app running) -> strictly Launch, Host Menu (omit Quit App and Refresh)
        val homeIdle = CynthiaTvUiState(
            screen = TvScreen.HUB,
            hosts = listOf(host),
            selectedHostId = "h1",
            apps = listOf(HubAppUiItem(idleApp)),
        )
        val idleTileHints = ContextualHintResolver.resolve(homeIdle, HomeFocusZone.APP_TILE, idleApp)
        assertEquals(listOf("A" to "Launch", "Y" to "Host Menu"), idleTileHints.map { it.keyLabel to it.actionLabel })

        // Home: Running App tile focused -> Resume, Quit App, Host Menu
        val homeRunning = homeIdle.copy(apps = listOf(HubAppUiItem(idleApp), HubAppUiItem(runningApp)))
        val runningTileHints = ContextualHintResolver.resolve(homeRunning, HomeFocusZone.APP_TILE, runningApp)
        assertEquals(listOf("A" to "Resume", "X" to "Quit App", "Y" to "Host Menu"), runningTileHints.map { it.keyLabel to it.actionLabel })

        // Home: Idle App tile focused while ANOTHER app is running -> Launch, Quit App, Host Menu
        val otherWhileRunningHints = ContextualHintResolver.resolve(homeRunning, HomeFocusZone.APP_TILE, idleApp)
        assertEquals(listOf("A" to "Launch", "X" to "Quit App", "Y" to "Host Menu"), otherWhileRunningHints.map { it.keyLabel to it.actionLabel })

        // Home: Single-host Host Pill focused -> (A) Host Menu, (X) Refresh
        val singleHostPillHints = ContextualHintResolver.resolve(homeIdle, HomeFocusZone.HOST_PILL, null)
        assertEquals(listOf("A" to "Host Menu", "X" to "Refresh"), singleHostPillHints.map { it.keyLabel to it.actionLabel })

        // Home: Multi-host Host Pill focused -> (A) Switch PC, (Y) Host Menu, (X) Refresh
        val secondHost = HubHostUiItem(
            profile = HostProfile(id = "h2", name = "livingroom-pc", hostAddress = "100.64.0.12"),
            route = HostConnectionRoute.DIRECT_TAILSCALE,
        )
        val multiHostState = homeIdle.copy(hosts = listOf(host, secondHost))
        val multiHostPillHints = ContextualHintResolver.resolve(multiHostState, HomeFocusZone.HOST_PILL, null)
        assertEquals(listOf("A" to "Switch PC", "Y" to "Host Menu", "X" to "Refresh"), multiHostPillHints.map { it.keyLabel to it.actionLabel })

        // Home: Header action buttons (Refresh / Add Host / Settings) focused -> Select, Host Menu, Refresh
        val headerHints = ContextualHintResolver.resolve(homeRunning, HomeFocusZone.HEADER_ACTION, null)
        assertEquals(listOf("A" to "Select", "Y" to "Host Menu", "X" to "Refresh"), headerHints.map { it.keyLabel to it.actionLabel })

        // Switch Gaming PC modal -> Switch PC, Host Menu, Back
        val switchModalState = multiHostState.copy(switchHostModalOpen = true)
        val switchHints = ContextualHintResolver.resolve(switchModalState, HomeFocusZone.HOST_PILL, null)
        assertEquals(listOf("A" to "Switch PC", "Y" to "Host Menu", "B" to "Back"), switchHints.map { it.keyLabel to it.actionLabel })

        // Add Gaming PC modal -> Select, Scan LAN, Back
        val addModalState = homeIdle.copy(addHostModal = AddHostModalState(visible = true))
        val addHints = ContextualHintResolver.resolve(addModalState, HomeFocusZone.APP_TILE, idleApp)
        assertEquals(listOf("A" to "Select", "X" to "Scan LAN", "B" to "Back"), addHints.map { it.keyLabel to it.actionLabel })

        // Host Menu modal -> Select, Back
        val hostMenuState = homeIdle.copy(hostMenuHostId = "h1")
        val hostMenuHints = ContextualHintResolver.resolve(hostMenuState, HomeFocusZone.HOST_PILL, null)
        assertEquals(listOf("A" to "Select", "B" to "Back"), hostMenuHints.map { it.keyLabel to it.actionLabel })

        // Settings screen -> Select, Back
        val settingsHints = ContextualHintResolver.resolve(CynthiaTvUiState(screen = TvScreen.SETTINGS))
        assertEquals(listOf("A" to "Select", "B" to "Back"), settingsHints.map { it.keyLabel to it.actionLabel })

        // Starting Stream loading screen -> Select, Cancel
        val launchingHints = ContextualHintResolver.resolve(
            CynthiaTvUiState(
                screen = TvScreen.STREAMING,
                launchingStream = LaunchingStreamState("Steam Big Picture", "Negotiating…"),
            )
        )
        assertEquals(listOf("A" to "Select", "B" to "Cancel"), launchingHints.map { it.keyLabel to it.actionLabel })

        // Active gameplay -> completely unmounted (empty)
        val gameplayHints = ContextualHintResolver.resolve(
            CynthiaTvUiState(screen = TvScreen.STREAMING, launchingStream = null, activeOverlay = StreamOverlay.NONE)
        )
        assertTrue(gameplayHints.isEmpty())
    }

    @Test
    fun appLibraryPartitionerSeparatesUtilitiesFromSyncedGamesCleanly() {
        val desktop = HubAppUiItem(RemoteApp(id = "1", uuid = "u-desk", index = 0, title = "Desktop"))
        val playnite = HubAppUiItem(
            RemoteApp(
                id = "2",
                uuid = "u-pn",
                index = 1,
                title = "Playnite",
                virtualDisplay = true,
                detached = listOf("\"C:\\Playnite\\Playnite.FullscreenApp.exe\""),
            )
        )
        val steamBp = HubAppUiItem(
            RemoteApp(
                id = "3",
                uuid = "u-sbp",
                index = 2,
                title = "Steam Big Picture",
                virtualDisplay = true,
                detached = listOf("steam://open/bigpicture"),
            )
        )
        val remoteInput = HubAppUiItem(RemoteApp(id = "4", uuid = "u-ri", index = 3, title = "Remote Input", remoteSession = "input"))
        val remoteMonitor = HubAppUiItem(RemoteApp(id = "5", uuid = "u-rm", index = 4, title = "Remote Monitor", remoteSession = "monitor"))

        // Utilities-only host -> hasSyncedGames == false, deterministic quick-launch priority order
        val utilOnly = AppLibraryPartitioner.partition(listOf(steamBp, remoteInput, desktop, remoteMonitor, playnite))
        assertFalse(utilOnly.hasSyncedGames)
        assertEquals(
            listOf("Desktop", "Playnite", "Steam Big Picture", "Remote Monitor", "Remote Input"),
            utilOnly.utilities.map { it.app.title },
        )
        assertTrue(utilOnly.games.isEmpty())

        // Mixed host with Steam/Playnite synced games -> two-tier partition
        val terraria = HubAppUiItem(
            RemoteApp(
                id = "6",
                uuid = "u-ter",
                index = 5,
                title = "Terraria",
                steamId = "105600",
                libraryManaged = true,
                cmd = "cmd /c start \"\" steam://rungameid/105600",
            )
        )
        val mk1 = HubAppUiItem(
            RemoteApp(
                id = "7",
                uuid = "u-mk1",
                index = 6,
                title = "Mortal Kombat 1",
                playniteId = "pn-mk1",
            )
        )
        val mixed = AppLibraryPartitioner.partition(listOf(terraria, desktop, mk1, playnite, remoteInput, remoteMonitor, steamBp))
        assertTrue(mixed.hasSyncedGames)
        assertEquals(
            listOf("Desktop", "Playnite", "Steam Big Picture", "Remote Monitor", "Remote Input"),
            mixed.utilities.map { it.app.title },
        )
        assertEquals(listOf("Terraria", "Mortal Kombat 1"), mixed.games.map { it.app.title })
    }
}
