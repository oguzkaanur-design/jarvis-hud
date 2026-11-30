package com.murekkep.notes;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Keeps one AlarmManager alarm per note reminder. The web app owns the list;
 * this class only mirrors it into SharedPreferences so alarms survive a reboot
 * and the app being closed or updated.
 *
 * A notification action can snooze a reminder without opening the app. That
 * new time is kept here as well, then handed back to the page with
 * {@link #takeSnoozes(Context)} before the page replaces the native list.
 */
final class Reminders {
    static final String CHANNEL = "murekkep-reminders";
    static final String ALARM_CHANNEL = "murekkep-reminders-alarm";
    static final String ALARM_FALLBACK_CHANNEL = "murekkep-reminders-alarm-sound";
    static final String SNOOZE_CHANNEL = "murekkep-reminders-snoozed";
    static final String SNOOZE_TAG = "murekkep-reminder-snooze";
    static final int SNOOZE_MINUTES = 10;
    private static final String PREFS = "murekkep.reminders";
    private static final String KEY = "items";
    private static final String SNOOZES = "snoozes";

    private Reminders() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL, "Hatırlatıcılar", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Notlar için kurduğun saatli hatırlatıcılar");
        manager.createNotificationChannel(channel);

        // The ring itself comes from AlarmRing; this channel stays silent so
        // the sound is not started twice. The fallback channel below carries
        // the sound when AlarmRing cannot start.
        NotificationChannel alarm = new NotificationChannel(
                ALARM_CHANNEL,
                "Alarmlı hatırlatıcılar",
                NotificationManager.IMPORTANCE_HIGH);
        alarm.setDescription("Alarm sesiyle çalan not hatırlatıcıları");
        alarm.setSound(null, null);
        alarm.enableVibration(true);
        alarm.setVibrationPattern(new long[]{0, 700, 500, 700, 500, 900});
        alarm.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(alarm);

        // AlarmRing plays the ringtone itself. When it cannot start one (no
        // alarm sound on the device, a broken ringtone file), the reminder is
        // posted on this channel instead, so the system still plays a sound and
        // vibrates rather than letting the alarm go by silently.
        NotificationChannel fallback = new NotificationChannel(
                ALARM_FALLBACK_CHANNEL,
                "Alarmlı hatırlatıcılar (yedek ses)",
                NotificationManager.IMPORTANCE_HIGH);
        fallback.setDescription(
                "Alarm sesi çalınamadığında hatırlatıcıyı sesle ve titreşimle duyurur");
        Uri sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM);
        if (sound == null) sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        if (sound == null) sound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        if (sound != null) {
            fallback.setSound(sound, new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
        }
        fallback.enableVibration(true);
        fallback.setVibrationPattern(new long[]{0, 700, 500, 700, 500, 900});
        fallback.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        manager.createNotificationChannel(fallback);

        // The snooze confirmation is informational: the reminder already rang,
        // so it must not make another sound just because it was postponed.
        NotificationChannel snoozed = new NotificationChannel(
                SNOOZE_CHANNEL,
                "Ertelenen hatırlatıcılar",
                NotificationManager.IMPORTANCE_LOW);
        snoozed.setDescription("Erteleme onayı ve geri alma");
        snoozed.setSound(null, null);
        snoozed.enableVibration(false);
        snoozed.setShowBadge(false);
        manager.createNotificationChannel(snoozed);
    }

    /** Replaces the stored list with the JSON sent by the web app. */
    static synchronized int sync(Context context, String json) {
        SharedPreferences prefs = prefs(context);
        JSONArray incoming = parse(json);
        // An older page build may not know about snoozes yet. Keep the native
        // snooze when it sends the old, already-due time.
        JSONArray merged = mergeSnoozes(prefs, incoming);
        cancelStored(context, prefs.getString(KEY, "[]"));
        prefs.edit().putString(KEY, merged.toString()).apply();
        pruneSnoozes(prefs, merged);
        return scheduleStored(context);
    }

    /** Re-arms future alarms after a reboot, update or permission change. */
    static synchronized int reschedule(Context context) {
        return scheduleStored(context);
    }

    /**
     * Moves one stored reminder into the future and schedules it again. The
     * returned time is zero when the reminder no longer exists.
     */
    static synchronized long snooze(Context context, String id, int minutes) {
        if (id == null || id.isEmpty()) return 0;
        SharedPreferences prefs = prefs(context);
        JSONArray list = parse(prefs.getString(KEY, "[]"));
        JSONObject target = findItem(list, id);
        if (target == null) return 0;

        long at = System.currentTimeMillis() + Math.max(1, minutes) * 60_000L;
        try {
            target.put("at", at);
        } catch (Exception ignored) {
            return 0;
        }
        prefs.edit().putString(KEY, list.toString()).apply();
        recordSnooze(prefs, id, at);
        schedule(
                context,
                id,
                target.optString("title", ""),
                target.optString("body", ""),
                at,
                target.optBoolean("alarm", false));
        return at;
    }

    /** Removes a snoozed reminder after its undo action is tapped. */
    static synchronized void undoSnooze(Context context, String id) {
        if (id == null || id.isEmpty()) return;
        cancel(context, id);
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) {
            manager.cancel(SNOOZE_TAG, codeFor(id));
            manager.cancel(codeFor(id));
        }
    }

    /**
     * Returns and clears the snoozes applied from notifications. The page
     * merges these times into its local list before the next sync; clearing
     * here also dismisses the matching undo notifications so a stale “Geri al”
     * cannot act on a reminder the page has already taken over.
     */
    static synchronized String takeSnoozes(Context context) {
        SharedPreferences prefs = prefs(context);
        String raw = prefs.getString(SNOOZES, "[]");
        prefs.edit().putString(SNOOZES, "[]").apply();
        cancelSnoozeNotifications(context, raw);
        return raw == null ? "[]" : raw;
    }

    static synchronized void cancel(Context context, String id) {
        if (id == null || id.isEmpty()) return;
        SharedPreferences prefs = prefs(context);
        JSONArray next = new JSONArray();
        try {
            JSONArray list = new JSONArray(prefs.getString(KEY, "[]"));
            for (int i = 0; i < list.length(); i += 1) {
                JSONObject item = list.optJSONObject(i);
                if (item == null) continue;
                if (!id.equals(item.optString("id", ""))) next.put(item);
            }
        } catch (Exception ignored) {
            // A corrupt list is replaced by an empty one below.
        }
        prefs.edit().putString(KEY, next.toString()).apply();
        clearSnooze(prefs, id);
        cancelAlarm(context, id);
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(SNOOZE_TAG, codeFor(id));
    }

    private static int scheduleStored(Context context) {
        ensureChannel(context);
        String raw = prefs(context).getString(KEY, "[]");
        int scheduled = 0;
        try {
            JSONArray list = new JSONArray(raw == null ? "[]" : raw);
            long now = System.currentTimeMillis();
            for (int i = 0; i < list.length(); i += 1) {
                JSONObject item = list.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "");
                long at = item.optLong("at", 0);
                if (id.isEmpty() || at <= now + 1000) continue;
                schedule(
                        context,
                        id,
                        item.optString("title", ""),
                        item.optString("body", ""),
                        at,
                        item.optBoolean("alarm", false));
                scheduled += 1;
            }
        } catch (Exception ignored) {
            // A corrupt list leaves the existing alarms untouched.
        }
        return scheduled;
    }

    private static void schedule(
            Context context, String id, String title, String body, long at, boolean alarm) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) return;
        PendingIntent pending = pending(context, id, title, body, alarm);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    && !manager.canScheduleExactAlarms()) {
                // Without the special exact-alarm grant Android may batch this;
                // it still arrives, just not to the exact minute.
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending);
            } else {
                manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending);
            }
        } catch (SecurityException denied) {
            manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending);
        }
    }

    private static void cancelStored(Context context, String raw) {
        try {
            JSONArray list = new JSONArray(raw == null ? "[]" : raw);
            for (int i = 0; i < list.length(); i += 1) {
                JSONObject item = list.optJSONObject(i);
                if (item == null) continue;
                String id = item.optString("id", "");
                if (!id.isEmpty()) cancelAlarm(context, id);
            }
        } catch (Exception ignored) {
            // Nothing to cancel when the stored list cannot be parsed.
        }
    }

    private static void cancelAlarm(Context context, String id) {
        AlarmManager manager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (manager == null) return;
        PendingIntent pending = pending(context, id, "", "", false);
        manager.cancel(pending);
        pending.cancel();
    }

    private static PendingIntent pending(
            Context context, String id, String title, String body, boolean alarm) {
        Intent intent = new Intent(context, ReminderReceiver.class);
        intent.setAction(ReminderReceiver.REMIND);
        intent.putExtra("id", id);
        intent.putExtra("title", title);
        intent.putExtra("body", body);
        intent.putExtra("alarm", alarm);
        return PendingIntent.getBroadcast(
                context,
                codeFor(id),
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static JSONArray parse(String raw) {
        try {
            return new JSONArray(raw == null ? "[]" : raw);
        } catch (Exception ignored) {
            return new JSONArray();
        }
    }

    private static JSONObject findItem(JSONArray list, String id) {
        for (int i = 0; i < list.length(); i += 1) {
            JSONObject item = list.optJSONObject(i);
            if (item != null && id.equals(item.optString("id", ""))) return item;
        }
        return null;
    }

    private static JSONObject findSnooze(JSONArray snoozes, String id) {
        for (int i = 0; i < snoozes.length(); i += 1) {
            JSONObject item = snoozes.optJSONObject(i);
            if (item != null && id.equals(item.optString("id", ""))) return item;
        }
        return null;
    }

    private static JSONArray readSnoozes(SharedPreferences prefs) {
        return parse(prefs.getString(SNOOZES, "[]"));
    }

    /**
     * Keeps a native snooze when a web build that predates this feature sends
     * the original, already-due time. A future time from the page wins because
     * it is a deliberate new reminder.
     */
    private static JSONArray mergeSnoozes(SharedPreferences prefs, JSONArray incoming) {
        JSONArray snoozes = readSnoozes(prefs);
        if (snoozes.length() == 0) return incoming;
        long now = System.currentTimeMillis();
        for (int i = 0; i < incoming.length(); i += 1) {
            JSONObject item = incoming.optJSONObject(i);
            if (item == null) continue;
            long at = item.optLong("at", 0);
            if (at > now) continue;
            JSONObject snooze = findSnooze(snoozes, item.optString("id", ""));
            if (snooze == null) continue;
            long snoozedAt = snooze.optLong("at", 0);
            if (snoozedAt <= now || snoozedAt <= at) continue;
            try {
                item.put("at", snoozedAt);
            } catch (Exception ignored) {
                // Leave the original value when this object cannot be edited.
            }
        }
        return incoming;
    }

    private static void recordSnooze(SharedPreferences prefs, String id, long at) {
        JSONArray current = readSnoozes(prefs);
        JSONArray next = new JSONArray();
        boolean replaced = false;
        for (int i = 0; i < current.length(); i += 1) {
            JSONObject item = current.optJSONObject(i);
            if (item == null) continue;
            if (!id.equals(item.optString("id", ""))) {
                next.put(item);
                continue;
            }
            // Keep one record per note even if an older list has duplicates.
            if (replaced) continue;
            replaced = true;
            JSONObject record = new JSONObject();
            try {
                record.put("id", id);
                record.put("at", at);
                next.put(record);
            } catch (Exception ignored) {
                // Keep the old record rather than losing the snooze entirely.
                next.put(item);
            }
        }
        if (!replaced) {
            JSONObject record = new JSONObject();
            try {
                record.put("id", id);
                record.put("at", at);
                next.put(record);
            } catch (Exception ignored) {
                // No usable record; the item's new alarm is still scheduled.
            }
        }
        prefs.edit().putString(SNOOZES, next.toString()).apply();
    }

    private static void pruneSnoozes(SharedPreferences prefs, JSONArray items) {
        JSONArray current = readSnoozes(prefs);
        if (current.length() == 0) return;
        JSONArray next = new JSONArray();
        for (int i = 0; i < current.length(); i += 1) {
            JSONObject record = current.optJSONObject(i);
            if (record == null) continue;
            String id = record.optString("id", "");
            JSONObject item = findItem(items, id);
            if (item != null && item.optLong("at", 0) == record.optLong("at", 0)) {
                next.put(record);
            }
        }
        prefs.edit().putString(SNOOZES, next.toString()).apply();
    }

    private static void clearSnooze(SharedPreferences prefs, String id) {
        JSONArray current = readSnoozes(prefs);
        JSONArray next = new JSONArray();
        for (int i = 0; i < current.length(); i += 1) {
            JSONObject item = current.optJSONObject(i);
            if (item == null) continue;
            if (!id.equals(item.optString("id", ""))) next.put(item);
        }
        prefs.edit().putString(SNOOZES, next.toString()).apply();
    }

    private static void cancelSnoozeNotifications(Context context, String raw) {
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        JSONArray list = parse(raw);
        for (int i = 0; i < list.length(); i += 1) {
            JSONObject item = list.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id", "");
            if (!id.isEmpty()) manager.cancel(SNOOZE_TAG, codeFor(id));
        }
    }

    /** A stable, non-negative request code for a note id. */
    static int codeFor(String id) {
        return id.hashCode() & 0x7fffffff;
    }
}
