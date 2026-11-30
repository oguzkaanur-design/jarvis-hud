package com.murekkep.notes;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

/** Fires when a note reminder's alarm goes off and shows the notification. */
public class ReminderReceiver extends BroadcastReceiver {
    static final String REMIND = "com.murekkep.notes.REMIND";
    static final String DISMISS = "com.murekkep.notes.DISMISS";
    static final String SNOOZE = "com.murekkep.notes.SNOOZE";
    static final String UNDO_SNOOZE = "com.murekkep.notes.UNDO_SNOOZE";

    @Override
    public void onReceive(Context context, Intent intent) {
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);

        if (DISMISS.equals(intent.getAction())) {
            AlarmRing.stop();
            if (manager != null) manager.cancel(intent.getIntExtra("code", 0));
            return;
        }

        // Undo is local cleanup, so it still works if permission was revoked
        // after the reminder was posted.
        if (UNDO_SNOOZE.equals(intent.getAction())) {
            AlarmRing.stop();
            String id = intent.getStringExtra("id");
            int code = intent.getIntExtra("code", 0);
            if (id != null && !id.isEmpty()) Reminders.undoSnooze(context, id);
            if (manager != null) {
                manager.cancel(Reminders.SNOOZE_TAG, code);
                manager.cancel(code);
            }
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }

        if (SNOOZE.equals(intent.getAction())) {
            snooze(context, manager, intent);
            return;
        }

        String noteId = intent.getStringExtra("id");
        if (noteId == null || noteId.isEmpty()) return;
        String title = intent.getStringExtra("title");
        String body = intent.getStringExtra("body");
        if (title == null || title.trim().isEmpty()) title = "Mürekkep";
        if (body == null) body = "";
        boolean alarm = intent.getBooleanExtra("alarm", false);

        Reminders.ensureChannel(context);
        if (manager == null) return;

        // AlarmRing plays the ringtone on a silent channel. If it cannot start,
        // the fallback channel plays its own sound and vibration so an alarm
        // reminder is never completely silent.
        String channel = Reminders.CHANNEL;
        if (alarm) {
            channel = AlarmRing.start(context)
                    ? Reminders.ALARM_CHANNEL
                    : Reminders.ALARM_FALLBACK_CHANNEL;
        }

        int code = Reminders.codeFor(noteId);
        Intent open = new Intent(context, MainActivity.class);
        open.setAction(Intent.ACTION_VIEW);
        open.setData(Uri.parse(MainActivity.APP_URL + "?open=" + Uri.encode(noteId)));
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(
                context,
                code,
                open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        // Dismissing (or opening) the alarm stops the ringtone immediately.
        Intent dismiss = new Intent(context, ReminderReceiver.class);
        dismiss.setAction(DISMISS);
        dismiss.putExtra("code", code);
        PendingIntent stop = PendingIntent.getBroadcast(
                context,
                code,
                dismiss,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent snooze = new Intent(context, ReminderReceiver.class);
        snooze.setAction(SNOOZE);
        snooze.putExtra("id", noteId);
        snooze.putExtra("code", code);
        snooze.putExtra("title", title);
        snooze.putExtra("body", body);
        snooze.putExtra("alarm", alarm);
        PendingIntent snoozeIntent = PendingIntent.getBroadcast(
                context,
                code,
                snooze,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, channel)
                : new Notification.Builder(context);
        builder.setSmallIcon(R.drawable.ic_reminder)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(tap)
                .setAutoCancel(true)
                .setPriority(Notification.PRIORITY_HIGH)
                .addAction(
                        0,
                        context.getString(R.string.reminder_snooze_10),
                        snoozeIntent);

        if (alarm) {
            builder.setCategory(Notification.CATEGORY_ALARM)
                    .setVisibility(Notification.VISIBILITY_PUBLIC)
                    .setDeleteIntent(stop)
                    .addAction(
                            0,
                            context.getString(R.string.reminder_close),
                            stop);
            // Waking the screen with the note needs Android 14's user grant.
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                    || manager.canUseFullScreenIntent()) {
                builder.setFullScreenIntent(tap, true);
            }
        } else {
            builder.setCategory(Notification.CATEGORY_REMINDER);
        }

        // A late reminder replaces the old undo note, so “Geri al” can never
        // undo a different snooze than the one it was shown for.
        manager.cancel(Reminders.SNOOZE_TAG, code);
        manager.notify(code, builder.build());
    }

    private void snooze(Context context, NotificationManager manager, Intent intent) {
        String id = intent.getStringExtra("id");
        if (id == null || id.isEmpty()) return;
        int code = intent.getIntExtra("code", Reminders.codeFor(id));
        AlarmRing.stop();
        if (manager != null) manager.cancel(code);

        long at = Reminders.snooze(context, id, Reminders.SNOOZE_MINUTES);
        if (at <= 0 || manager == null) return;

        String title = intent.getStringExtra("title");
        String body = intent.getStringExtra("body");
        if (title == null || title.trim().isEmpty()) title = context.getString(R.string.app_name);
        if (body == null) body = "";
        showSnoozed(context, manager, id, title, body, at, code);
    }

    private void showSnoozed(
            Context context,
            NotificationManager manager,
            String noteId,
            String title,
            String body,
            long at,
            int code) {
        Intent open = new Intent(context, MainActivity.class);
        open.setAction(Intent.ACTION_VIEW);
        open.setData(Uri.parse(MainActivity.APP_URL + "?open=" + Uri.encode(noteId)));
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent tap = PendingIntent.getActivity(
                context,
                code,
                open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Intent undo = new Intent(context, ReminderReceiver.class);
        undo.setAction(UNDO_SNOOZE);
        undo.putExtra("id", noteId);
        undo.putExtra("code", code);
        PendingIntent undoIntent = PendingIntent.getBroadcast(
                context,
                code,
                undo,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        String when = context.getString(
                R.string.reminder_snoozed_text,
                Reminders.SNOOZE_MINUTES);
        String detail = body.isEmpty() ? title : title + "\n" + body;

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(context, Reminders.SNOOZE_CHANNEL)
                : new Notification.Builder(context);
        builder.setSmallIcon(R.drawable.ic_reminder)
                .setContentTitle(context.getString(R.string.reminder_snoozed_title))
                .setContentText(title)
                .setStyle(new Notification.BigTextStyle().bigText(detail + "\n\n" + when))
                .setContentIntent(tap)
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_REMINDER)
                .setPriority(Notification.PRIORITY_DEFAULT)
                .setWhen(at)
                .setShowWhen(true)
                .setOnlyAlertOnce(true)
                .addAction(
                        0,
                        context.getString(R.string.reminder_undo),
                        undoIntent);
        manager.notify(Reminders.SNOOZE_TAG, code, builder.build());
    }
}
