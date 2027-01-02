package com.cynthia.uitv.hub

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Text
import com.cynthia.core.api.RemoteApp
import com.cynthia.uitv.state.CynthiaTvUiState
import com.cynthia.uitv.state.TvScreen
import com.cynthia.uitv.theme.CynthiaFonts
import com.cynthia.uitv.theme.CynthiaPalette

/**
 * Single gamepad/remote hint chip rendered inside the bottom-right contextual action pill bar.
 */
data class ContextualActionHint(
    val keyLabel: String,
    val actionLabel: String,
)

enum class HomeFocusZone {
    HOST_PILL,
    HEADER_ACTION,
    APP_TILE,
}

/**
 * Pure contextual hint resolver matching `packages/client-ui` `.oneui-hint-capsule`
 * and dynamic Android TV focus contexts.
 */
object ContextualHintResolver {
    fun resolve(
        state: CynthiaTvUiState,
        homeFocusZone: HomeFocusZone = HomeFocusZone.HOST_PILL,
        focusedApp: RemoteApp? = null,
    ): List<ContextualActionHint> {
        // Active gameplay: completely unmounted (empty list)
        if (state.screen == TvScreen.STREAMING) {
            return if (state.launchingStream != null) {
                listOf(
                    ContextualActionHint("A", "Select"),
                    ContextualActionHint("B", "Cancel"),
                )
            } else {
                emptyList()
            }
        }

        if (state.screen == TvScreen.SETTINGS) {
            return listOf(
                ContextualActionHint("A", "Select"),
                ContextualActionHint("B", "Back"),
            )
        }

        // Hub screen: active modals take precedence over background Home focus
        if (state.switchHostModalOpen && state.hosts.isNotEmpty()) {
            return listOf(
                ContextualActionHint("A", "Switch PC"),
                ContextualActionHint("Y", "Host Menu"),
                ContextualActionHint("B", "Back"),
            )
        }
        if (state.addHostModal.visible) {
            return listOf(
                ContextualActionHint("A", "Select"),
                ContextualActionHint("X", "Scan LAN"),
                ContextualActionHint("B", "Back"),
            )
        }
        if (state.hasActiveHubModal) {
            return listOf(
                ContextualActionHint("A", "Select"),
                ContextualActionHint("B", "Back"),
            )
        }

        val hasHost = state.selectedHost != null
        val multiHost = state.hosts.size > 1
        return when (homeFocusZone) {
            HomeFocusZone.APP_TILE -> buildList {
                add(ContextualActionHint("A", if (focusedApp?.running == true) "Resume" else "Launch"))
                if (state.hasRunningApp) {
                    add(ContextualActionHint("X", "Quit App"))
                }
                if (hasHost) {
                    add(ContextualActionHint("Y", "Host Menu"))
                }
            }

            HomeFocusZone.HOST_PILL -> buildList {
                if (multiHost) {
                    add(ContextualActionHint("A", "Switch PC"))
                    add(ContextualActionHint("Y", "Host Menu"))
                    add(ContextualActionHint("X", "Refresh"))
                } else {
                    add(ContextualActionHint("A", if (hasHost) "Host Menu" else "Select"))
                    add(ContextualActionHint("X", "Refresh"))
                }
            }

            HomeFocusZone.HEADER_ACTION -> buildList {
                add(ContextualActionHint("A", "Select"))
                if (hasHost) {
                    add(ContextualActionHint("Y", "Host Menu"))
                }
                add(ContextualActionHint("X", "Refresh"))
            }
        }
    }
}

/**
 * Persistent bottom-right contextual gamepad action pill bar matching
 * `packages/client-ui/src/cynthia-ui/styles.css` (`.oneui-hint-capsule`):
 * - `rgba(13, 16, 33, 0.94)` satin fill, `1.dp` `rgba(169, 184, 255, 0.14)` subtle periwinkle border
 * - `#A9B8FF` `Space Grotesk` tabular-nums keycap chips around `A`, `B`, `X`, `Y`
 * - Non-focusable (`canFocus = false`), rendered above modal scrims, and unmounted during gameplay
 */
@Composable
fun ContextualActionPillBar(
    hints: List<ContextualActionHint>,
    modifier: Modifier = Modifier,
) {
    if (hints.isEmpty()) return
    Row(
        modifier = modifier
            .focusProperties { canFocus = false }
            .clip(RoundedCornerShape(999.dp))
            .background(CynthiaPalette.SurfaceOverlay)
            .border(1.dp, CynthiaPalette.BorderSubtle, RoundedCornerShape(999.dp))
            .padding(horizontal = 18.dp, vertical = 9.dp),
        horizontalArrangement = Arrangement.spacedBy(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (hint in hints) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(7.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .defaultMinSize(minWidth = 26.dp)
                        .height(22.dp)
                        .clip(RoundedCornerShape(999.dp))
                        .background(CynthiaPalette.SurfaceHover)
                        .border(1.dp, CynthiaPalette.BorderStrong, RoundedCornerShape(999.dp))
                        .padding(horizontal = 7.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = hint.keyLabel,
                        fontSize = 11.sp,
                        fontFamily = CynthiaFonts.Accent,
                        fontWeight = FontWeight.Bold,
                        color = CynthiaPalette.Periwinkle,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                    )
                }
                Text(
                    text = hint.actionLabel,
                    fontSize = 13.sp,
                    fontFamily = CynthiaFonts.Body,
                    fontWeight = FontWeight.Medium,
                    color = CynthiaPalette.TextSecondary,
                )
            }
        }
    }
}
