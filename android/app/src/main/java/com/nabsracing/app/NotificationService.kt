package com.nabsracing.app

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import com.google.androidbrowserhelper.trusted.DelegationService

// Shows the site's notifications for Chrome, in a channel of the app's own that
// pops up and vibrates.
//
// The library's channel has normal importance, which only puts an icon in the
// status bar. An app cannot raise a channel that exists, so this is a new one, and
// the old one is taken away. The library must not touch it either: it declares its
// channel again with every message, and that lowers a more important one. So the
// message is put up here, without calling super.
// From then on the channel belongs to the phone's owner: what they change stays.
@SuppressLint("MissingPermission") // areNotificationsEnabled() is false without it
class NotificationService : DelegationService() {

    override fun onAreNotificationsEnabled(channelName: String): Boolean =
        super.onAreNotificationsEnabled(CHANNEL_NAME)

    override fun onNotifyNotificationWithChannel(
        platformTag: String, platformId: Int, notification: Notification, channelName: String,
    ): Boolean {
        val manager = getSystemService(NotificationManager::class.java)
        if (!manager.areNotificationsEnabled()) return false
        prepareChannel(manager)
        if (manager.getNotificationChannel(CHANNEL_ID).importance == NotificationManager.IMPORTANCE_NONE) return false
        val ours = Notification.Builder.recoverBuilder(this, notification).setChannelId(CHANNEL_ID).build()
        manager.notify(platformTag, platformId, ours)
        return true
    }

    companion object {
        const val CHANNEL_NAME = "League notifications"

        // The library's own way from a name to an id (TrustedWebActivityService).
        const val CHANNEL_ID = "league_notifications_channel_id"

        fun prepareChannel(manager: NotificationManager) {
            if (manager.getNotificationChannel(CHANNEL_ID) != null) return
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_HIGH)
                    .apply { enableVibration(true) },
            )
            manager.notificationChannels
                .filter { it.id != CHANNEL_ID && it.id.endsWith("_channel_id") }
                .forEach { manager.deleteNotificationChannel(it.id) }
        }
    }
}
