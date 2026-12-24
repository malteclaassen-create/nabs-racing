package com.nabsracing.app

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.widget.ScrollView
import com.google.androidbrowserhelper.trusted.LauncherActivity
import com.google.androidbrowserhelper.trusted.ManageDataLauncherActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

// The app's front door opens without throwing, with this app's manifest
// settings (launch address, colours, splash screen). Robolectric runs the
// unshrunk code, so a fault that only R8 introduces is not caught here. Nor is
// what the launcher does only when a real browser is installed, which is why the
// activities it needs then are checked by name below.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class LaunchSmokeTest {
    @Test
    fun launcherStarts() {
        Robolectric.buildActivity(StartActivity::class.java).setup()
    }

    // On a phone with Chrome, every start switches on the site settings entry
    // (ManageDataLauncherActivity.addSiteSettingsShortcut). Without it in the
    // manifest the app crashed on first launch, on a Samsung with Android 16.
    @Test
    fun theActivitiesTheLauncherSwitchesOnAreDeclared() {
        val context = Robolectric.buildActivity(StartActivity::class.java).get()
        context.packageManager.getActivityInfo(ComponentName(context, ManageDataLauncherActivity::class.java), 0)
    }

    // Chrome looks for the app that opens the site's address and gives it the
    // notifications; in 1.5 none did, and they came from Chrome as "possible spam".
    // A sign-in coming back must not land in the app when it began in the browser.
    @Test
    fun theAppOpensTheHomePageAndNothingElseOfTheSite() {
        val packages = RuntimeEnvironment.getApplication().packageManager
        fun opens(url: String) = packages.queryIntentActivities(
            Intent(Intent.ACTION_VIEW, Uri.parse(url)), PackageManager.MATCH_DEFAULT_ONLY,
        ).any { it.activityInfo.packageName == "com.nabsracing.app" }
        assertTrue(opens("https://nabsracing.com/"))
        assertTrue(opens("https://nabsracing.com"))
        assertFalse(opens("https://nabsracing.com/auth/discord/callback?code=x"))
    }

    // Asked once at the door, and never again after a no.
    @Test
    fun asksForNotificationsOnce() {
        // With an address, because without one the launcher closes when another is
        // still open (from the tests above), and without the flag it starts itself anew.
        val fromAWidget = Intent(Intent.ACTION_VIEW, Uri.parse("https://nabsracing.com/")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        fun asked() = shadowOf(Robolectric.buildActivity(StartActivity::class.java, fromAWidget).setup().get())
            .lastRequestedPermission?.requestedPermissions?.toList()
        assertEquals(listOf(Manifest.permission.POST_NOTIFICATIONS), asked())
        assertNull(asked())
    }

    // Icons placed on a home screen, and the widgets, open the app by this name.
    @Test
    fun theOldNameOfTheFrontDoorStillOpensTheApp() {
        val app = RuntimeEnvironment.getApplication()
        val info = app.packageManager.getActivityInfo(ComponentName(app, LauncherActivity::class.java), 0)
        assertEquals(StartActivity::class.java.name, info.targetActivity)
    }

    // The library's quiet channel gives way to one that pops up and vibrates; what
    // the owner sets on it later is left alone.
    @Test
    fun notificationsPopUpAndVibrate() {
        val manager = RuntimeEnvironment.getApplication().getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel("allgemein_channel_id", "Allgemein", NotificationManager.IMPORTANCE_DEFAULT),
        )
        val service = Robolectric.setupService(NotificationService::class.java)
        val fromChrome = Notification.Builder(service, "sites").setSmallIcon(R.drawable.ic_notification).build()
        repeat(2) { assertTrue(service.onNotifyNotificationWithChannel("test", 1, fromChrome, "Allgemein")) }
        assertEquals(NotificationService.CHANNEL_ID, manager.activeNotifications.single().notification.channelId)
        val channel = manager.notificationChannels.single()
        assertEquals(NotificationService.CHANNEL_ID, channel.id)
        assertEquals(NotificationManager.IMPORTANCE_HIGH, channel.importance)
        assertTrue(channel.shouldVibrate())
    }

    // The widget's settings open, with the driver name first: below the widget
    // list, the keyboard covered it while it was typed.
    @Test
    fun widgetSettingsOpenWithTheNameFirst() {
        val intent = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 7)
        val activity = Robolectric.buildActivity(WidgetConfigActivity::class.java, intent).setup().get()
        val driver = activity.findViewById<View>(R.id.driver)
        val kind = activity.findViewById<View>(R.id.kind)
        val column = driver.parent as ViewGroup
        assertTrue(column.indexOfChild(driver) < column.indexOfChild(kind))
    }

    // The screen that shows a crash must not be the thing that crashes.
    @Test
    fun crashScreenShowsTheError() {
        val intent = Intent().putExtra(CrashActivity.EXTRA_TRACE, "java.lang.IllegalStateException: boom")
        val activity = Robolectric.buildActivity(CrashActivity::class.java, intent).setup().get()
        val root = activity.window.decorView.findViewById<ViewGroup>(android.R.id.content).getChildAt(0)
        assertTrue(root is ScrollView)
    }
}
