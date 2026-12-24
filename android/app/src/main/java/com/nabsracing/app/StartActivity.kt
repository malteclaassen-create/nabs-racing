package com.nabsracing.app

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import com.google.androidbrowserhelper.trusted.LauncherActivity

// The app's front door: the library's launcher, plus one question the first time.
//
// The site's notifications are shown by this app, so the app needs the phone's
// permission. The site asks for it when its switch is turned on, but Chrome skips
// that question if the site was allowed in Chrome before, and then goes on showing
// the notifications itself, silently or as "possible spam". So the app asks, once:
// whoever says no is not asked again at the door.
class StartActivity : LauncherActivity() {
    private var waiting = false

    override fun shouldLaunchImmediately(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return true
        val prefs = getSharedPreferences("start", Context.MODE_PRIVATE)
        if (prefs.getBoolean(ASKED, false)) return true
        prefs.edit().putBoolean(ASKED, true).apply()
        waiting = true
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        return false
    }

    // Yes, no or tapped away: the site opens either way.
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (!waiting) return
        waiting = false
        launchTwa()
    }

    private companion object {
        const val ASKED = "asked_notifications"
    }
}
