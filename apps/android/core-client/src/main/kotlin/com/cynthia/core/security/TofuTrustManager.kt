package com.cynthia.core.security

import com.cynthia.core.network.NetworkBoundaryPolicy
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import java.io.IOException
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSession
import javax.net.ssl.X509TrustManager

/**
 * Verification policy for [TofuTrustManager].
 *
 * - [STRICT_PINNED]: All normal post-pairing `:47990` traffic. Fails closed on missing pin
 *   ([UntrustedHostCertificateException]) or rotated certificate ([CertificateRotationException]).
 * - [PAIRING_PROBE]: Used ONLY during explicit initial pairing / TOFU handshake. Captures the
 *   presented leaf certificate in memory without persisting it until the caller validates
 *   authentication and explicitly invokes [TofuCertificateManager.confirmAndPin].
 */
enum class TofuVerificationMode {
    STRICT_PINNED,
    PAIRING_PROBE,
}

/**
 * Custom [X509TrustManager] implementing Trust-On-First-Use (TOFU) X.509 SHA-256 pinning
 * for direct Vibepollo `:47990` self-signed HTTPS connections.
 */
class TofuTrustManager(
    private val host: String,
    private val port: Int,
    private val mode: TofuVerificationMode,
    private val pinStore: CertPinStore,
    private val onCertificateRotated: ((CertRotationPrompt) -> Unit)? = null,
) : X509TrustManager {

    val hostKey: String = HostPinKey.forEndpoint(host, port)

    private val capturedIdentity = AtomicReference<CertificateIdentity?>(null)

    /** Returns the leaf certificate presented during the most recent TLS handshake on this manager. */
    fun lastPresentedCertificate(): CertificateIdentity? = capturedIdentity.get()

    override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
        throw CertificateException("Client certificate validation is not supported by TofuTrustManager.")
    }

    override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
        if (!NetworkBoundaryPolicy.isAllowedPrivateOrTailscaleHost(host)) {
            throw CertificateException("Refusing TOFU TLS connection to non-private/non-Tailscale host: $host")
        }
        val leaf = chain?.firstOrNull()
            ?: throw CertificateException("Server presented an empty certificate chain for $hostKey.")
        val presented = CertFingerprint.extractIdentity(leaf)
        capturedIdentity.set(presented)

        when (mode) {
            TofuVerificationMode.PAIRING_PROBE -> {
                // Capture only; caller must verify authenticated response and call confirmAndPin().
                return
            }

            TofuVerificationMode.STRICT_PINNED -> {
                val pinned = pinStore.getPin(hostKey)
                    ?: throw UntrustedHostCertificateException(hostKey, presented)
                if (pinned.sha256Hex != presented.sha256Hex) {
                    val rotationErr = CertificateRotationException(
                        hostKey = hostKey,
                        expectedSha256Hex = pinned.sha256Hex,
                        presented = presented,
                    )
                    onCertificateRotated?.invoke(rotationErr.toPrompt())
                    throw rotationErr
                }
            }
        }
    }

    override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
}

/**
 * Custom [HostnameVerifier] bound to a specific `(host, port)` and [TofuTrustManager].
 *
 * Self-signed Vibepollo certificates typically carry `CN=Sunshine`/`CN=Vibepollo` rather
 * than a LAN or Tailscale IP SAN; instead of disabling verification, this verifier checks
 * that the connected hostname matches the expected target AND re-verifies the peer leaf
 * certificate SHA-256 against the pinned/captured TOFU identity.
 */
class TofuHostnameVerifier(
    private val expectedHost: String,
    private val mode: TofuVerificationMode,
    private val pinStore: CertPinStore,
    private val trustManager: TofuTrustManager,
) : HostnameVerifier {

    override fun verify(hostname: String?, session: SSLSession?): Boolean {
        if (hostname.isNullOrBlank() || session == null) return false
        if (!hostname.trim().equals(expectedHost.trim(), ignoreCase = true)) return false
        if (!NetworkBoundaryPolicy.isAllowedPrivateOrTailscaleHost(hostname)) return false

        val leaf = runCatching { session.peerCertificates.firstOrNull() as? X509Certificate }
            .getOrNull() ?: return false
        val presentedSha256 = CertFingerprint.sha256Hex(leaf)

        return when (mode) {
            TofuVerificationMode.STRICT_PINNED -> {
                val pinned = pinStore.getPin(trustManager.hostKey) ?: return false
                pinned.sha256Hex == presentedSha256
            }

            TofuVerificationMode.PAIRING_PROBE -> {
                val captured = trustManager.lastPresentedCertificate() ?: return false
                captured.sha256Hex == presentedSha256
            }
        }
    }
}

/**
 * Result of a [TofuCertificateManager.createPairingProbeClient] handle, pairing an
 * OkHttp client with its probe trust manager so the caller can read the captured leaf
 * certificate after an authenticated `:47990` response and persist it via [confirmAndPin].
 */
class TofuPairingProbeHandle(
    val hostKey: String,
    val client: OkHttpClient,
    private val trustManager: TofuTrustManager,
) {
    fun capturedCertificate(): CertificateIdentity? = trustManager.lastPresentedCertificate()
}

/**
 * Central TOFU X.509 SHA-256 certificate manager for direct Vibepollo `:47990` HTTPS clients.
 *
 * - Produces pinned [OkHttpClient] instances sharing a single [ConnectionPool] & [Dispatcher].
 * - Fails closed when a host has no stored pin or rotates its certificate.
 * - Exposes [pendingRotation] for UI re-trust confirmation dialogs and requires explicit
 *   [approveRotation] or [confirmAndPin] calls to mutate stored pins.
 */
class TofuCertificateManager(
    private val pinStore: CertPinStore,
    private val clockEpochMs: () -> Long = { System.currentTimeMillis() },
    baseClient: OkHttpClient? = null,
) {
    private val sharedBaseClient: OkHttpClient = baseClient ?: OkHttpClient.Builder()
        .connectionPool(ConnectionPool(8, 5, TimeUnit.MINUTES))
        .dispatcher(Dispatcher())
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    private val _pendingRotation = MutableStateFlow<CertRotationPrompt?>(null)

    /** Latest certificate rotation mismatch requiring explicit user re-trust confirmation. */
    val pendingRotation: StateFlow<CertRotationPrompt?> = _pendingRotation.asStateFlow()

    fun getPin(host: String, port: Int): PinnedHostCertificate? =
        pinStore.getPin(HostPinKey.forEndpoint(host, port))

    fun getPinByKey(hostKey: String): PinnedHostCertificate? = pinStore.getPin(hostKey)

    fun isPinned(host: String, port: Int): Boolean = getPin(host, port) != null

    /**
     * Persists a verified leaf certificate for `(host, port)` after explicit initial pairing
     * or authenticated `:47990` probe confirmation.
     */
    fun confirmAndPin(host: String, port: Int, identity: CertificateIdentity): PinnedHostCertificate {
        val hostKey = HostPinKey.forEndpoint(host, port)
        return confirmAndPinByKey(hostKey, identity)
    }

    fun confirmAndPinByKey(hostKey: String, identity: CertificateIdentity): PinnedHostCertificate {
        val pin = PinnedHostCertificate(
            hostKey = hostKey,
            sha256Hex = identity.sha256Hex,
            subjectDn = identity.subjectDn,
            notAfterEpochMs = identity.notAfterEpochMs,
            pinnedAtEpochMs = clockEpochMs(),
        )
        pinStore.savePin(pin)
        sharedBaseClient.connectionPool.evictAll()
        if (_pendingRotation.value?.hostKey == hostKey) {
            _pendingRotation.value = null
        }
        return pin
    }

    /**
     * Explicitly approves a detected certificate rotation, overwriting the stored pin and
     * clearing [pendingRotation].
     */
    fun approveRotation(prompt: CertRotationPrompt): PinnedHostCertificate =
        confirmAndPinByKey(prompt.hostKey, prompt.presented)

    /**
     * Rejects a detected certificate rotation, leaving the previously pinned fingerprint intact
     * and clearing [pendingRotation].
     */
    fun rejectRotation(hostKey: String) {
        if (_pendingRotation.value?.hostKey == hostKey) {
            _pendingRotation.value = null
        }
    }

    fun clearPin(host: String, port: Int) {
        val hostKey = HostPinKey.forEndpoint(host, port)
        pinStore.removePin(hostKey)
        sharedBaseClient.connectionPool.evictAll()
        if (_pendingRotation.value?.hostKey == hostKey) {
            _pendingRotation.value = null
        }
    }

    /**
     * Builds a strict TOFU-pinned [OkHttpClient] for all post-pairing direct `:47990` HTTPS
     * traffic to `(host, port)`. Never accepts unpinned or rotated certificates.
     */
    fun createPinnedClient(
        host: String,
        port: Int,
        onRotationDetected: ((CertRotationPrompt) -> Unit)? = null,
    ): OkHttpClient {
        val trustManager = TofuTrustManager(
            host = host,
            port = port,
            mode = TofuVerificationMode.STRICT_PINNED,
            pinStore = pinStore,
            onCertificateRotated = { prompt ->
                _pendingRotation.value = prompt
                onRotationDetected?.invoke(prompt)
            },
        )
        return buildClient(host, port, TofuVerificationMode.STRICT_PINNED, trustManager)
    }

    /**
     * Builds a one-shot pairing probe handle for the initial authenticated `:47990` handshake.
     * Captures the leaf certificate in memory without persisting it until the caller verifies
     * the server response and invokes [confirmAndPin].
     */
    fun createPairingProbeClient(host: String, port: Int): TofuPairingProbeHandle {
        val trustManager = TofuTrustManager(
            host = host,
            port = port,
            mode = TofuVerificationMode.PAIRING_PROBE,
            pinStore = pinStore,
        )
        val client = buildClient(host, port, TofuVerificationMode.PAIRING_PROBE, trustManager)
        return TofuPairingProbeHandle(
            hostKey = trustManager.hostKey,
            client = client,
            trustManager = trustManager,
        )
    }

    private fun buildClient(
        host: String,
        port: Int,
        mode: TofuVerificationMode,
        trustManager: TofuTrustManager,
    ): OkHttpClient {
        require(NetworkBoundaryPolicy.isAllowedPrivateOrTailscaleHost(host)) {
            "Direct Vibepollo TOFU client only permits private LAN, loopback, or Tailscale hosts: $host"
        }
        val sslContext = SSLContext.getInstance("TLS").apply {
            init(null, arrayOf(trustManager), SecureRandom())
        }
        val verifier = TofuHostnameVerifier(
            expectedHost = host,
            mode = mode,
            pinStore = pinStore,
            trustManager = trustManager,
        )
        val expectedHost = host.trim()
        val enforceHttpsEndpointInterceptor = Interceptor { chain ->
            val req = chain.request()
            val url = req.url
            if (url.scheme != "https") {
                throw IOException("TOFU Vibepollo client forbids cleartext scheme: ${url.scheme}")
            }
            if (!url.host.equals(expectedHost, ignoreCase = true) || url.port != port) {
                throw IOException(
                    "TOFU client bound to $expectedHost:$port refused request to ${url.host}:${url.port}"
                )
            }
            if (!NetworkBoundaryPolicy.isAllowedPrivateOrTailscaleHost(url.host)) {
                throw IOException("Refusing direct Vibepollo request to non-private host: ${url.host}")
            }
            chain.proceed(req)
        }

        return sharedBaseClient.newBuilder()
            .sslSocketFactory(sslContext.socketFactory, trustManager)
            .hostnameVerifier(verifier)
            .addInterceptor(enforceHttpsEndpointInterceptor)
            .build()
    }
}
