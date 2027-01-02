package com.cynthia.core.api

import com.cynthia.core.model.HostProfile
import com.cynthia.core.security.CertRotationPrompt
import com.cynthia.core.security.TofuCertificateManager
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.atomic.AtomicReference

open class VibepolloApiException(
    message: String,
    val httpStatus: Int? = null,
    cause: Throwable? = null,
) : IOException(message, cause)

class VibepolloAuthException(
    httpStatus: Int,
    detail: String,
) : VibepolloApiException(
    "Vibepollo authentication failed ($httpStatus): $detail",
    httpStatus = httpStatus,
)

class VibepolloSessionConflictException(
    val serverError: String,
    val activeAppName: String = "",
    val activeSessions: Int = 1,
) : VibepolloApiException(serverError, httpStatus = 409)

class VibepolloDisplayLockException(
    val serverError: String,
    httpStatus: Int? = 409,
) : VibepolloApiException(serverError, httpStatus = httpStatus)

/**
 * Direct `:47990` TOFU-pinned HTTPS REST & WebRTC signaling client for Nonary/Vibepollo.
 *
 * Operates with zero runtime dependency on `CynthiaBridge` (`:47991`).
 * Never logs raw Bearer tokens or credentials.
 */
class VibepolloApiClient(
    val host: String,
    val port: Int = HostProfile.DEFAULT_VIBEPOLLO_PORT,
    private val apiTokenProvider: () -> String,
    private val tofuManager: TofuCertificateManager,
    private val onRotationDetected: ((CertRotationPrompt) -> Unit)? = null,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val vddRetryDelayMs: Long = VDD_RELEASE_RETRY_DELAY_MS,
    private val answerPollIntervalMs: Long = ANSWER_POLL_INTERVAL_MS,
    private val answerTimeoutMs: Long = ANSWER_TIMEOUT_MS,
    private val idleWaitTimeoutMs: Long = IDLE_WAIT_TIMEOUT_MS,
    private val restartInitialWaitMs: Long = RESTART_INITIAL_WAIT_MS,
    private val restartPollIntervalMs: Long = RESTART_POLL_INTERVAL_MS,
    private val restartPollTimeoutMs: Long = RESTART_POLL_TIMEOUT_MS,
    private val json: Json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        explicitNulls = false
    },
) {
    companion object {
        const val VDD_RELEASE_MAX_ATTEMPTS: Int = 8
        const val VDD_RELEASE_RETRY_DELAY_MS: Long = 2_000L
        const val ANSWER_POLL_INTERVAL_MS: Long = 250L
        const val ANSWER_TIMEOUT_MS: Long = 30_000L
        const val IDLE_POLL_INTERVAL_MS: Long = 250L
        const val IDLE_WAIT_TIMEOUT_MS: Long = 6_000L
        const val RESTART_INITIAL_WAIT_MS: Long = 5_000L
        const val RESTART_POLL_INTERVAL_MS: Long = 1_000L
        const val RESTART_POLL_TIMEOUT_MS: Long = 25_000L

        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        private val DISPLAY_RELEASE_REGEX =
            Regex("still being released|capture stops|display is busy", RegexOption.IGNORE_CASE)

        fun isDisplayReleaseRetryable(httpStatus: Int?, message: String): Boolean {
            val statusOk = httpStatus == null || httpStatus == 400 || httpStatus == 409 || httpStatus == 503
            return statusOk && DISPLAY_RELEASE_REGEX.containsMatchIn(message)
        }

        fun isSessionConflictMessage(message: String): Boolean {
            val lower = message.lowercase()
            return lower.contains("rtsp session already active") ||
                lower.contains("session already active") ||
                lower.contains("already streaming") ||
                lower.contains("another application is already running") ||
                lower.contains("different application") ||
                lower.contains("another webrtc capture is active") ||
                lower.contains("webrtc capture is active")
        }

        private const val ORPHANED_VIDEO_AGE_MS: Long = 30_000L
    }

    val baseUrl: String = "https://${host.trim()}:$port"

    private val httpClient: OkHttpClient = tofuManager.createPinnedClient(
        host = host,
        port = port,
        onRotationDetected = onRotationDetected,
    )

    private val cachedCsrfToken = AtomicReference("")

    /**
     * Returns a pinned HTTPS [OkHttpClient] with `Authorization: Bearer` attached for
     * authenticated cover-art loading (e.g. Coil 3 `OkHttpNetworkFetcherFactory`).
     */
    fun createAuthenticatedCoverClient(): OkHttpClient =
        CoverArtPolicy.withBearerAuth(httpClient, apiTokenProvider)

    fun buildCoverUrl(app: RemoteApp): String {
        val path = if (app.uuid.isNotBlank()) {
            val encoded = URLEncoder.encode(app.uuid, Charsets.UTF_8.name())
            "/api/apps/$encoded/cover"
        } else {
            "/api/covers/${app.index}"
        }
        return "$baseUrl$path"
    }

    suspend fun getCapabilities(): HostCapabilities {
        val body = requestJson("GET", "/api/webrtc/capabilities")
        val raw = json.decodeFromString<RawVibepolloCapabilities>(body)
        return HostCapabilities.normalize(raw)
    }

    suspend fun getSessionStatus(): SessionStatus {
        return try {
            val body = requestJson("GET", "/api/session/status")
            json.decodeFromString<SessionStatus>(body)
        } catch (_: Exception) {
            SessionStatus()
        }
    }

    suspend fun getApps(): RemoteAppsSnapshot {
        val appsBody = requestJson("GET", "/api/apps")
        val rawApps = json.decodeFromString<RawVibepolloAppsPayload>(appsBody)
        val status = getSessionStatus()
        val currentUuid = rawApps.currentApp.trim()

        var runningAppId: String? = null
        val normalized = rawApps.apps.mapIndexed { idx, entry ->
            val numericId = entry.id?.trim()?.takeIf { it.isNotEmpty() } ?: (idx + 1).toString()
            val uuid = entry.uuid.trim()
            val title = entry.name.ifBlank { "App $numericId" }
            val coverVer = entry.imageVersion.ifBlank { entry.coverVersion }

            val isRunning = (currentUuid.isNotEmpty() && uuid.isNotEmpty() && uuid.equals(currentUuid, ignoreCase = true)) ||
                (currentUuid.isNotEmpty() && currentUuid.equals(numericId, ignoreCase = true)) ||
                (currentUuid.isEmpty() && status.appRunning && status.appName.isNotBlank() && title.equals(status.appName.trim(), ignoreCase = true))
            if (isRunning) {
                runningAppId = numericId
            }

            val libraryManaged = entry.steamManaged.isTruthyFlag() || entry.playniteManaged.isTruthyFlag()
            RemoteApp(
                id = numericId,
                uuid = uuid,
                index = idx,
                title = title,
                running = isRunning,
                paused = isRunning && status.paused,
                remoteSession = entry.remoteSession.trim().lowercase(),
                virtualDisplay = entry.virtualDisplay,
                coverVersion = coverVer,
                artworkAvailable = uuid.isNotEmpty() || entry.imagePath.isNotBlank(),
                steamId = entry.steamId.trim(),
                playniteId = entry.playniteId.trim(),
                lutrisId = entry.lutrisId.trim(),
                libraryManaged = libraryManaged,
                cmd = entry.cmd.trim(),
                detached = entry.detached.map { it.trim() }.filter { it.isNotEmpty() },
            )
        }
        return RemoteAppsSnapshot(
            apps = normalized,
            runningAppId = runningAppId,
            currentAppUuid = currentUuid,
            sessionStatus = status,
        )
    }

    suspend fun listWebRtcSessions(): List<ActiveWebRtcSessionInfo> {
        return try {
            val body = requestJson("GET", "/api/webrtc/sessions")
            json.decodeFromString<ListWebRtcSessionsResponse>(body).sessions
        } catch (_: Exception) {
            emptyList()
        }
    }

    /**
     * Deletes stale/orphaned WebRTC sessions (e.g. sessions with no SDP offer/answer or
     * stalled video capture) when no host app is running. Returns count of deleted sessions.
     */
    suspend fun cleanupOrphanedWebRtcSessions(forceAll: Boolean = false): Int {
        val sessions = listWebRtcSessions()
        if (sessions.isEmpty()) return 0
        val toDelete = if (forceAll) {
            sessions
        } else {
            sessions.filter { s ->
                !s.hasRemoteOffer || !s.hasLocalAnswer || s.lastVideoAgeMs > ORPHANED_VIDEO_AGE_MS
            }
        }
        var deleted = 0
        for (session in toDelete) {
            if (session.id.isNotBlank()) {
                deleteSessionQuietly(session.id)
                deleted += 1
            }
        }
        return deleted
    }

    /**
     * Creates a Vibepollo WebRTC session with automatic VDD release retry (up to 8 attempts,
     * escalating with `POST /api/apps/close` on attempt 2), automatic orphaned WebRTC session
     * cleanup when no app is running, and RTSP/active-session conflict classification.
     */
    suspend fun createSession(
        request: CreateWebRtcSessionRequest,
        onStatus: ((String) -> Unit)? = null,
    ): CreateWebRtcSessionResponse {
        val payload = json.encodeToString(request)
        var cleanedOrphansOnce = false
        for (attempt in 1..VDD_RELEASE_MAX_ATTEMPTS) {
            try {
                val body = requestJson("POST", "/api/webrtc/sessions", payload)
                val parsed = json.decodeFromString<CreateWebRtcSessionResponse>(body)
                if (parsed.session?.id.isNullOrBlank()) {
                    throw VibepolloApiException(
                        parsed.error ?: "Vibepollo did not return a WebRTC session ID."
                    )
                }
                return parsed
            } catch (err: VibepolloApiException) {
                val msg = err.message.orEmpty()
                if (isDisplayReleaseRetryable(err.httpStatus, msg)) {
                    if (attempt < VDD_RELEASE_MAX_ATTEMPTS) {
                        if (attempt == 2) {
                            onStatus?.invoke("Force-closing orphaned virtual display ($attempt/$VDD_RELEASE_MAX_ATTEMPTS)…")
                            runCatching { requestJson("POST", "/api/apps/close", "{}") }
                        } else {
                            onStatus?.invoke("Waiting for virtual display release ($attempt/$VDD_RELEASE_MAX_ATTEMPTS)…")
                        }
                        if (vddRetryDelayMs > 0) delay(vddRetryDelayMs)
                        continue
                    }
                    throw VibepolloDisplayLockException(msg, err.httpStatus)
                }
                if (isSessionConflictMessage(msg)) {
                    val lower = msg.lowercase()
                    if (!cleanedOrphansOnce && lower.contains("webrtc capture is active")) {
                        cleanedOrphansOnce = true
                        val status = getSessionStatus()
                        if (!status.appRunning) {
                            onStatus?.invoke("Clearing orphaned WebRTC session…")
                            val removed = cleanupOrphanedWebRtcSessions(forceAll = false)
                            if (removed > 0) {
                                continue
                            }
                        }
                    }
                    throw VibepolloSessionConflictException(serverError = msg)
                }
                throw err
            }
        }
        throw VibepolloDisplayLockException("Virtual display release timed out.")
    }

    suspend fun sendOfferAndWaitForAnswer(
        sessionId: String,
        offerSdp: String,
    ): WebRtcAnswerResponse {
        val encodedId = URLEncoder.encode(sessionId, Charsets.UTF_8.name())
        val offerPayload = json.encodeToString(WebRtcOfferRequest(type = "offer", sdp = offerSdp))
        val offerRespBody = requestJson("POST", "/api/webrtc/sessions/$encodedId/offer", offerPayload)
        if (offerRespBody.isNotBlank()) {
            val immediate = runCatching { json.decodeFromString<WebRtcAnswerResponse>(offerRespBody) }.getOrNull()
            if (immediate != null) {
                if (!immediate.error.isNullOrBlank() && immediate.error != "Answer not ready") {
                    throw VibepolloApiException(immediate.error)
                }
                if (immediate.answerReady && !immediate.sdp.isNullOrBlank()) {
                    return immediate
                }
            }
        }

        val deadlineMs = System.currentTimeMillis() + answerTimeoutMs
        while (System.currentTimeMillis() < deadlineMs) {
            val pollBody = requestJson("GET", "/api/webrtc/sessions/$encodedId/answer")
            val polled = json.decodeFromString<WebRtcAnswerResponse>(pollBody)
            if (polled.answerReady && !polled.sdp.isNullOrBlank()) {
                return polled
            }
            if (!polled.error.isNullOrBlank() && polled.error != "Answer not ready") {
                throw VibepolloApiException(polled.error)
            }
            delay(answerPollIntervalMs)
        }
        throw VibepolloApiException("Timed out waiting for Vibepollo WebRTC SDP answer.")
    }

    suspend fun postIceCandidates(sessionId: String, candidates: List<IceCandidateDto>) {
        if (candidates.isEmpty()) return
        val encodedId = URLEncoder.encode(sessionId, Charsets.UTF_8.name())
        val payload = json.encodeToString(PostIceCandidatesRequest(candidates))
        requestJson("POST", "/api/webrtc/sessions/$encodedId/ice", payload)
    }

    suspend fun getIceCandidates(sessionId: String, since: Int): GetIceCandidatesResponse {
        val encodedId = URLEncoder.encode(sessionId, Charsets.UTF_8.name())
        val body = requestJson("GET", "/api/webrtc/sessions/$encodedId/ice?since=$since")
        return json.decodeFromString<GetIceCandidatesResponse>(body)
    }

    suspend fun deleteSessionQuietly(sessionId: String) {
        if (sessionId.isBlank()) return
        val encodedId = URLEncoder.encode(sessionId, Charsets.UTF_8.name())
        runCatching { requestJson("DELETE", "/api/webrtc/sessions/$encodedId") }
    }

    suspend fun closeHostAppAndWaitIdle(): SessionStatus {
        requestJson("POST", "/api/apps/close", "{}")
        val deadlineMs = System.currentTimeMillis() + idleWaitTimeoutMs
        while (System.currentTimeMillis() < deadlineMs) {
            val status = getSessionStatus()
            if (status.activeSessions == 0 && !status.appRunning) {
                return status
            }
            if (!status.appRunning && status.activeSessions > 0) {
                cleanupOrphanedWebRtcSessions(forceAll = true)
            }
            delay(IDLE_POLL_INTERVAL_MS)
        }
        return getSessionStatus()
    }

    suspend fun restartHostService(onStatus: ((String) -> Unit)? = null): Boolean {
        onStatus?.invoke("Closing active host app…")
        runCatching { requestJson("POST", "/api/apps/close", "{}") }

        onStatus?.invoke("Requesting Vibepollo restart (/api/restart)…")
        try {
            requestJson("POST", "/api/restart", "{}")
        } catch (authErr: VibepolloAuthException) {
            throw authErr
        } catch (_: IOException) {
            // Expected if Vibepollo closes the socket immediately during restart.
        }

        cachedCsrfToken.set("")
        if (restartInitialWaitMs > 0) delay(restartInitialWaitMs)

        val deadlineMs = System.currentTimeMillis() + restartPollTimeoutMs
        while (System.currentTimeMillis() < deadlineMs) {
            onStatus?.invoke("Waiting for Vibepollo (:47990) to return…")
            val backOnline = runCatching {
                requestJson("GET", "/api/session/status")
                true
            }.getOrDefault(false)
            if (backOnline) return true
            delay(restartPollIntervalMs)
        }
        throw VibepolloApiException("Timed out waiting for Vibepollo to return after /api/restart.")
    }

    private suspend fun ensureCsrfToken(forceRefresh: Boolean): String {
        val existing = cachedCsrfToken.get()
        if (existing.isNotEmpty() && !forceRefresh) return existing
        return withContext(ioDispatcher) {
            val req = buildBaseRequest("/api/csrf-token").get().build()
            runCatching {
                httpClient.newCall(req).execute().use { resp ->
                    if (resp.isSuccessful) {
                        val parsed = json.decodeFromString<CsrfTokenResponse>(resp.body?.string().orEmpty())
                        if (parsed.csrfToken.isNotBlank()) {
                            cachedCsrfToken.set(parsed.csrfToken)
                            return@use parsed.csrfToken
                        }
                    }
                    ""
                }
            }.getOrDefault("")
        }
    }

    private suspend fun requestJson(
        method: String,
        path: String,
        jsonBody: String? = null,
        allowCsrfRetry: Boolean = true,
    ): String {
        val isMutating = method == "POST" || method == "PUT" || method == "PATCH" || method == "DELETE"
        val csrf = if (isMutating) ensureCsrfToken(forceRefresh = false) else ""

        val result = withContext(ioDispatcher) {
            val builder = buildBaseRequest(path)
            if (csrf.isNotEmpty()) {
                builder.header("X-CSRF-Token", csrf)
            }
            val body = jsonBody?.toRequestBody(JSON_MEDIA_TYPE)
            when (method) {
                "GET" -> builder.get()
                "DELETE" -> if (body != null) builder.delete(body) else builder.delete()
                "POST" -> builder.post(body ?: "{}".toRequestBody(JSON_MEDIA_TYPE))
                "PUT" -> builder.put(body ?: "{}".toRequestBody(JSON_MEDIA_TYPE))
                "PATCH" -> builder.patch(body ?: "{}".toRequestBody(JSON_MEDIA_TYPE))
                else -> error("Unsupported HTTP method: $method")
            }

            httpClient.newCall(builder.build()).execute().use { resp ->
                resp.code to resp.body?.string().orEmpty()
            }
        }

        val (statusCode, text) = result
        if (statusCode in 200..299) {
            return text
        }

        val errorDetail = extractErrorDetail(text, statusCode)
        if (isMutating && allowCsrfRetry && statusCode == 400 && errorDetail.contains("csrf", ignoreCase = true)) {
            ensureCsrfToken(forceRefresh = true)
            return requestJson(method, path, jsonBody, allowCsrfRetry = false)
        }
        if (statusCode == 401 || statusCode == 403) {
            throw VibepolloAuthException(statusCode, errorDetail)
        }
        throw VibepolloApiException(errorDetail, httpStatus = statusCode)
    }

    private fun buildBaseRequest(path: String): Request.Builder {
        val token = apiTokenProvider().trim()
        return Request.Builder()
            .url("$baseUrl$path")
            .header("Accept", "application/json")
            .apply {
                if (token.isNotEmpty()) {
                    header("Authorization", "Bearer $token")
                }
            }
    }

    private fun extractErrorDetail(bodyText: String, httpStatus: Int): String {
        if (bodyText.isNotBlank()) {
            val env = runCatching { json.decodeFromString<VibepolloErrorEnvelope>(bodyText) }.getOrNull()
            val msg = env?.error?.trim()?.takeIf { it.isNotEmpty() }
                ?: env?.message?.trim()?.takeIf { it.isNotEmpty() }
            if (msg != null) return msg
        }
        return "HTTP $httpStatus"
    }
}
