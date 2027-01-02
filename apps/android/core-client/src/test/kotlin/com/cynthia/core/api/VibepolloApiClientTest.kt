package com.cynthia.core.api

import com.cynthia.core.model.StreamConfig
import com.cynthia.core.model.VideoCodec
import com.cynthia.core.security.CertFingerprint
import com.cynthia.core.security.InMemoryCertPinStore
import com.cynthia.core.security.TofuCertificateManager
import com.cynthia.core.webrtc.SessionLaunchPlanner
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.util.concurrent.TimeUnit

class VibepolloApiClientTest {

    private fun startPinnedVibepolloServer(): Pair<MockWebServer, TofuCertificateManager> {
        val cert = HeldCertificate.Builder()
            .commonName("Vibepollo-Direct")
            .duration(365, TimeUnit.DAYS)
            .build()
        val certs = HandshakeCertificates.Builder().heldCertificate(cert).build()
        val server = MockWebServer().apply {
            useHttps(certs.sslSocketFactory(), false)
            start()
        }
        val tofu = TofuCertificateManager(InMemoryCertPinStore())
        tofu.confirmAndPin("127.0.0.1", server.port, CertFingerprint.extractIdentity(cert.certificate))
        return server to tofu
    }

    @Test
    fun capabilitiesAppsCoverUrlAndCsrfAutoRefreshRetry() = runTest {
        val (server, tofu) = startPinnedVibepolloServer()
        try {
            val api = VibepolloApiClient(
                host = "127.0.0.1",
                port = server.port,
                apiTokenProvider = { "tok-123" },
                tofuManager = tofu,
                vddRetryDelayMs = 0L,
                answerPollIntervalMs = 5L,
            )

            // 1. Capabilities normalization
            server.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """
                    {
                      "enabled": true,
                      "availability": {"state": "ready", "reason": ""},
                      "hdr_policy_allows": true,
                      "codecs": {
                        "h264": {"supported": true, "hdr": false},
                        "hevc": {"supported": true, "hdr": true},
                        "av1": {"supported": false, "hdr": false}
                      },
                      "limits": {"min_bitrate_kbps": 5000, "max_bitrate_kbps": 150000, "max_fps": 120}
                    }
                    """.trimIndent()
                )
            )
            val caps = api.getCapabilities()
            assertNull(caps.readinessError())
            assertEquals(listOf(VideoCodec.H264, VideoCodec.HEVC), caps.supportedCodecs)
            assertEquals(listOf(VideoCodec.HEVC), caps.hdrCodecs)
            assertEquals(150_000, caps.maxBitrateKbps)

            // 2. Apps + running detection + cover URL
            server.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """
                    {
                      "current_app": "uuid-cyberpunk",
                      "apps": [
                        {"id": "1", "uuid": "uuid-desktop", "name": "Desktop", "virtual-display": true},
                        {"id": "2", "uuid": "uuid-cyberpunk", "name": "Cyberpunk 2077", "image-version": "v3"}
                      ]
                    }
                    """.trimIndent()
                )
            )
            server.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """{"activeSessions":1,"appRunning":true,"appName":"Cyberpunk 2077","paused":false}"""
                )
            )
            val appsSnap = api.getApps()
            assertEquals("2", appsSnap.runningAppId)
            assertFalse(appsSnap.apps[0].running)
            assertTrue(appsSnap.apps[1].running)
            assertEquals(
                "https://127.0.0.1:${server.port}/api/apps/uuid-cyberpunk/cover",
                api.buildCoverUrl(appsSnap.apps[1]),
            )

            // 3. CSRF token fetch + automatic 1-time retry on expired CSRF error
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"csrf_token":"csrf-stale"}"""))
            server.enqueue(MockResponse().setResponseCode(400).setBody("""{"error":"Invalid CSRF token"}"""))
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"csrf_token":"csrf-fresh"}"""))
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"status":true}"""))
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"activeSessions":0,"appRunning":false}"""))

            val closedStatus = api.closeHostAppAndWaitIdle()
            assertEquals(0, closedStatus.activeSessions)

            // Drain recorded requests and verify X-CSRF-Token rotation
            server.takeRequest() // capabilities
            server.takeRequest() // apps
            server.takeRequest() // session/status
            assertEquals("/api/csrf-token", server.takeRequest().path)
            val failedClose = server.takeRequest()
            assertEquals("csrf-stale", failedClose.getHeader("X-CSRF-Token"))
            assertEquals("/api/csrf-token", server.takeRequest().path)
            val retriedClose = server.takeRequest()
            assertEquals("csrf-fresh", retriedClose.getHeader("X-CSRF-Token"))
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun createSessionRetriesVddLockWithCloseNudgeAndCompletesSignaling() = runTest {
        val (server, tofu) = startPinnedVibepolloServer()
        try {
            val api = VibepolloApiClient(
                host = "127.0.0.1",
                port = server.port,
                apiTokenProvider = { "tok-456" },
                tofuManager = tofu,
                vddRetryDelayMs = 0L,
                answerPollIntervalMs = 5L,
            )

            // CSRF fetch once
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"csrf_token":"csrf-1"}"""))
            // Attempt 1 -> retryable VDD lock
            server.enqueue(
                MockResponse().setResponseCode(409).setBody(
                    """{"error":"The previous app's display is still being released; retry after its capture stops"}"""
                )
            )
            // Attempt 2 -> retryable VDD lock -> triggers POST /api/apps/close nudge
            server.enqueue(
                MockResponse().setResponseCode(409).setBody(
                    """{"error":"The previous app's display is still being released; retry after its capture stops"}"""
                )
            )
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"status":true}"""))
            // Attempt 3 -> session created!
            server.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """{"session":{"id":"sess-abc"},"ice_servers":[]}"""
                )
            )

            val created = api.createSession(
                CreateWebRtcSessionRequest(appId = 1, width = 3840, height = 2160, fps = 60, codec = "hevc", hdr = true)
            )
            assertEquals("sess-abc", created.session?.id)

            // Offer -> "Answer not ready" -> poll /answer -> answer SDP ready
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"answer_ready":false,"error":"Answer not ready"}"""))
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"answer_ready":true,"type":"answer","sdp":"v=0\r\n"}"""))
            val answer = api.sendOfferAndWaitForAnswer("sess-abc", "v=0\r\n")
            assertTrue(answer.answerReady)
            assertEquals("v=0\r\n", answer.sdp)

            // Post & poll ICE candidates (including Tailscale 100.x.y.z host candidate)
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"status":true}"""))
            api.postIceCandidates(
                "sess-abc",
                listOf(IceCandidateDto("candidate:1 1 udp 2122260223 100.90.1.2 51820 typ host", "0", 0)),
            )
            server.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """
                    {
                      "status": true,
                      "candidates": [
                        {"candidate":"candidate:2 1 udp 2122260223 100.88.12.34 50123 typ host","sdpMid":"0","sdpMLineIndex":0,"index":1}
                      ],
                      "next_since": 1
                    }
                    """.trimIndent()
                )
            )
            val iceResp = api.getIceCandidates("sess-abc", since = 0)
            assertEquals(1, iceResp.nextSince)
            assertEquals(1, iceResp.candidates.size)
            assertTrue(iceResp.candidates[0].candidate.contains("100.88.12.34"))

            // Delete session cleanly
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"status":true}"""))
            api.deleteSessionQuietly("sess-abc")
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun createSessionClassifiesRtspConflictAndRestartPollsUntilOnline() = runTest {
        val (server, tofu) = startPinnedVibepolloServer()
        try {
            val api = VibepolloApiClient(
                host = "127.0.0.1",
                port = server.port,
                apiTokenProvider = { "tok-789" },
                tofuManager = tofu,
                restartInitialWaitMs = 0L,
                restartPollIntervalMs = 5L,
                restartPollTimeoutMs = 1_000L,
            )

            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"csrf_token":"csrf-1"}"""))
            server.enqueue(MockResponse().setResponseCode(409).setBody("""{"error":"RTSP session already active"}"""))
            try {
                api.createSession(CreateWebRtcSessionRequest(appId = 1))
                fail("Expected VibepolloSessionConflictException")
            } catch (conflict: VibepolloSessionConflictException) {
                assertTrue(conflict.serverError.contains("RTSP session already active"))
            }

            // Restart host service: /api/apps/close -> /api/restart -> 503 -> 200 /api/session/status
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{}"""))
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{}"""))
            server.enqueue(MockResponse().setResponseCode(503).setBody("""{"error":"restarting"}"""))
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"activeSessions":0}"""))
            assertTrue(api.restartHostService())
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun createSessionAutoCleansOrphanedWebRtcCaptureAndRetriesOnce() = runTest {
        val (server, tofu) = startPinnedVibepolloServer()
        try {
            val api = VibepolloApiClient(
                host = "127.0.0.1",
                port = server.port,
                apiTokenProvider = { "tok-orphan" },
                tofuManager = tofu,
                vddRetryDelayMs = 0L,
            )

            // 1. CSRF token
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"csrf_token":"csrf-1"}"""))
            // 2. First POST /api/webrtc/sessions rejects due to orphaned capture with different settings
            server.enqueue(
                MockResponse().setResponseCode(409).setBody(
                    """{"error":"Another WebRTC capture is active with different video or audio settings. Disconnect it before switching codec, resolution, frame rate, bitrate, HDR, or audio mode."}"""
                )
            )
            // 3. GET /api/session/status -> appRunning=false (stale/orphaned session!)
            server.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """{"activeSessions":1,"appRunning":false,"appName":"","paused":false}"""
                )
            )
            // 4. GET /api/webrtc/sessions -> orphaned session with has_remote_offer=false
            server.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """{"sessions":[{"id":"ORPHAN-1","has_remote_offer":false,"has_local_answer":false,"last_video_age_ms":500000}]}"""
                )
            )
            // 5. DELETE /api/webrtc/sessions/ORPHAN-1 -> ok
            server.enqueue(MockResponse().setResponseCode(200).setBody("""{"status":true}"""))
            // 6. Retry POST /api/webrtc/sessions -> succeeds!
            server.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """{"session":{"id":"sess-clean"},"ice_servers":[]}"""
                )
            )

            val created = api.createSession(CreateWebRtcSessionRequest(appId = 758947874L))
            assertEquals("sess-clean", created.session?.id)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun appsParsingCapturesSteamMetadataCaseInsensitiveRunningAndPrecheckPlanner() = runTest {
        val (server, tofu) = startPinnedVibepolloServer()
        try {
            val api = VibepolloApiClient(
                host = "127.0.0.1",
                port = server.port,
                apiTokenProvider = { "tok-meta" },
                tofuManager = tofu,
            )

            server.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """
                    {
                      "current_app": "706c695b-9ff8-a20b-3c18-78a86a89cdaa",
                      "apps": [
                        {
                          "id": "758947874",
                          "uuid": "706C695B-9FF8-A20B-3C18-78A86A89CDAA",
                          "name": "Playnite",
                          "detached": ["\"C:\\\\Playnite\\\\Playnite.FullscreenApp.exe\""],
                          "virtual-display": true
                        },
                        {
                          "id": "3200000000",
                          "uuid": "53544541-4d00-5000-8000-000000019c80",
                          "name": "Terraria",
                          "cmd": "cmd /c start \"\" steam://rungameid/105600",
                          "steam-id": "105600",
                          "steam-managed": "auto"
                        }
                      ]
                    }
                    """.trimIndent()
                )
            )
            server.enqueue(
                MockResponse().setResponseCode(200).setBody(
                    """{"activeSessions":1,"appRunning":true,"appName":"Playnite","paused":false}"""
                )
            )

            val snap = api.getApps()
            val playnite = snap.apps[0]
            val terraria = snap.apps[1]

            // Case-insensitive UUID matching detects Playnite as running
            assertTrue(playnite.running)
            assertFalse(terraria.running)
            assertEquals("105600", terraria.steamId)
            assertTrue(terraria.libraryManaged)
            assertEquals(1, playnite.detached.size)

            // Precheck: same app auto-resumes even when requestedResume=false
            val sameDecision = SessionLaunchPlanner.resolvePrecheck(
                app = playnite.copy(running = false),
                liveSnapshot = snap,
                requestedResume = false,
                forceLaunch = false,
            )
            assertTrue(sameDecision.shouldResume)
            assertNull(sameDecision.conflictError)

            // Precheck: different app triggers conflict when another app is running
            val conflictDecision = SessionLaunchPlanner.resolvePrecheck(
                app = terraria,
                liveSnapshot = snap,
                requestedResume = false,
                forceLaunch = false,
            )
            assertFalse(conflictDecision.shouldResume)
            assertTrue(conflictDecision.conflictError?.activeAppName == "Playnite")

            // Precheck: orphaned activeSessions with appRunning=false does NOT falsely block launch
            val orphanedSnap = snap.copy(
                apps = snap.apps.map { it.copy(running = false) },
                runningAppId = null,
                currentAppUuid = "",
                sessionStatus = SessionStatus(activeSessions = 2, appRunning = false, appName = ""),
            )
            val orphanDecision = SessionLaunchPlanner.resolvePrecheck(
                app = playnite.copy(running = false),
                liveSnapshot = orphanedSnap,
                requestedResume = false,
                forceLaunch = false,
            )
            assertNull(orphanDecision.conflictError)
            assertFalse(orphanDecision.shouldResume)

            // Capability clamping: AV1 unsupported -> falls back to HEVC, HDR disabled when unsupported
            val hostCaps = HostCapabilities.normalize(
                RawVibepolloCapabilities(
                    hdrPolicyAllows = false,
                    codecs = mapOf(
                        "h264" to RawCodecCapability(supported = true, hdr = false),
                        "hevc" to RawCodecCapability(supported = true, hdr = true),
                        "av1" to RawCodecCapability(supported = false, hdr = false),
                    ),
                    limits = RawCapabilityLimits(minBitrateKbps = 5_000, maxBitrateKbps = 80_000, maxFps = 60),
                )
            )
            val clamped = SessionLaunchPlanner.clampConfigToCapabilities(
                StreamConfig(codec = VideoCodec.AV1, hdr = true, fps = 120, bitrateKbps = 120_000),
                hostCaps,
            )
            assertEquals(VideoCodec.HEVC, clamped.codec)
            assertFalse(clamped.hdr)
            assertEquals(60, clamped.fps)
            assertEquals(80_000, clamped.bitrateKbps)
        } finally {
            server.shutdown()
        }
    }
}
