package expo.modules.firebasetestlab

import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Firebase documents this read for Test Lab, and the same setting is present
 * on Play pre-launch devices (they run in Test Lab). Returns the raw string.
 * "unavailable" means the React context is not ready yet; "" means the setting
 * is absent. Neither value is a secret.
 */
class FirebaseTestLabModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("FirebaseTestLab")

    Function("readTestLabSetting") {
      val context = appContext.reactContext ?: return@Function "unavailable"
      Settings.System.getString(context.contentResolver, "firebase.test.lab") ?: ""
    }
  }
}
