package buzz.nostr.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.service.notification.StatusBarNotification;

import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;
import java.util.function.BiConsumer;

/**
 * Notifications for the page, which has none of its own in a window of an app: asks Android, hands
 * the page this phone's address at Google, and shows what the push server sends (push-server/fcm.js).
 * That only says what kind of thing happened. Calls with a name are in Calls.
 */
final class Notices {
    private static final int NOTICE = 5;
    private static final String MESSAGES = "messages";
    private static final String QUIET = "messages-silent";

    private static final Map<String, Integer> WORDS = new HashMap<>();
    static {
        WORDS.put("Incoming call", R.string.incoming_call);
        WORDS.put("Test call", R.string.test_call);
        WORDS.put("New message", R.string.new_message);
        WORDS.put("You received a zap", R.string.new_zap);
        WORDS.put("Reminder", R.string.reminder);
        WORDS.put("New like", R.string.new_like);
        WORDS.put("New follower", R.string.new_follower);
        WORDS.put("You were mentioned", R.string.new_mention);
        WORDS.put("New reply", R.string.new_reply);
        WORDS.put("New repost", R.string.new_repost);
        WORDS.put("Notifications work", R.string.it_works);
    }

    private final Context context;
    private final Calls calls;
    private final NotificationManager manager;
    /** Whether Android was asked, and the test the page still has to hear about. */
    private final SharedPreferences store;

    Notices(Context context, Calls calls) {
        this.context = context;
        this.calls = calls;
        manager = context.getSystemService(NotificationManager.class);
        store = context.getSharedPreferences("notices", Context.MODE_PRIVATE);
    }

    /* ------------------------------ asked by the page ---------------------------- */

    /** "granted", "denied", or "default" while Android can still ask. */
    private String permission(MainActivity activity) {
        if (allowed()) return "granted";
        boolean canAsk = Build.VERSION.SDK_INT >= 33 && !activity.has(Manifest.permission.POST_NOTIFICATIONS)
            && (!store.getBoolean("asked", false) || activity.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS));
        return canAsk ? "default" : "denied";
    }

    boolean allowed() { return Build.VERSION.SDK_INT < 24 || manager.areNotificationsEnabled(); }

    void asked() { store.edit().putBoolean("asked", true).apply(); }

    void ask(MainActivity activity, BiConsumer<String, String> answer) {
        if (!permission(activity).equals("default")) {
            state(activity, answer);
            return;
        }
        activity.ask(allowed -> {
            asked();
            // Android 14 may keep back ringing over the lock screen: its own page turns it on.
            if (allowed && Build.VERSION.SDK_INT >= 34 && !manager.canUseFullScreenIntent()) {
                activity.outside(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.fromParts("package", context.getPackageName(), null)));
            }
            state(activity, answer);
            calls.sendAddress();
        }, Manifest.permission.POST_NOTIFICATIONS);
    }

    /** `answer` gets the permission, and where the push server reaches this phone, if it can. */
    void state(MainActivity activity, BiConsumer<String, String> answer) {
        String permission = permission(activity);
        if (!permission.equals("granted") || FirebaseApp.getApps(context).isEmpty()) {
            answer.accept(permission, null);
            return;
        }
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(token ->
            answer.accept(permission, token.isSuccessful() ? "https://fcm.googleapis.com/app/" + token.getResult() : null));
    }

    /* --------------------------------- the server -------------------------------- */

    void show(Map<String, String> data) {
        Integer words = WORDS.get(data.get("say"));
        String path = data.get("path");
        if (words == null || path == null || !path.startsWith("/") || path.startsWith("//")) return;
        String test = data.get("test");
        boolean call = data.containsKey("call");
        MainActivity open = MainActivity.current();
        // The open app shows its own alerts. Only a test is shown over it.
        if (open != null && open.visible() && test == null) return;
        // Whoever calls isn't known here, but the phone still rings like for any call.
        if (call && calls.ringNameless(test != null, data)) {
            if (test != null) shown(test);
            return;
        }
        channels();
        // Sent quietly: it shows, without a sound.
        boolean sound = calls.sound() && !data.containsKey("silent");
        String channel = call ? calls.channel() : sound ? MESSAGES : QUIET;
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(context, channel) : older(call, sound);
        builder.setSmallIcon(R.drawable.notification)
            .setContentTitle("nostr.buzz")
            .setContentText(calls.words(words))
            .setCategory(call ? Notification.CATEGORY_CALL : Notification.CATEGORY_MESSAGE)
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(context, NOTICE, new Intent(Intent.ACTION_VIEW, Uri.parse("https://nostr.buzz" + path), context, MainActivity.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        if (call && Build.VERSION.SDK_INT >= 26) builder.setTimeoutAfter(Calls.RING_MS);
        Notification notice = builder.build();
        if (call && test == null) notice.flags |= Notification.FLAG_INSISTENT;
        // One per kind, by where it leads.
        manager.notify(call ? "call" : path, NOTICE, notice);
        if (test != null) shown(test);
    }

    /** Something the app itself has to say. */
    void tell(String tag, String title, String text, Uri path) {
        channels();
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(context, calls.sound() ? MESSAGES : QUIET) : older(false, calls.sound());
        manager.notify(tag, NOTICE, builder.setSmallIcon(R.drawable.notification).setContentTitle(title).setContentText(text).setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(context, 10, new Intent(Intent.ACTION_VIEW, path, context, MainActivity.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)).build());
    }

    private void shown(String test) {
        store.edit().putString("test", test).apply();
        tellTest();
    }

    @SuppressWarnings("deprecation") // Android 7 has no channels.
    private Notification.Builder older(boolean call, boolean sound) {
        return new Notification.Builder(context).setPriority(Notification.PRIORITY_HIGH)
            .setDefaults(sound ? Notification.DEFAULT_ALL : 0).setVibrate(call && sound ? new long[] {0, 1000, 1000} : null);
    }

    /** The page waits for the test it asked for, and may not have been running when it came. */
    void tellTest() {
        String test = store.getString("test", null);
        if (test != null && calls.send(Calls.json("type", "test", "test", test))) store.edit().remove("test").apply();
    }

    /** Everything waiting is in the app now. */
    void clear() {
        for (StatusBarNotification shown : manager.getActiveNotifications()) {
            if (shown.getId() == NOTICE) manager.cancel(shown.getTag(), NOTICE);
        }
    }

    private void channels() {
        calls.channels();
        if (Build.VERSION.SDK_INT < 26) return;
        manager.createNotificationChannel(new NotificationChannel(MESSAGES, calls.words(R.string.messages), NotificationManager.IMPORTANCE_HIGH));
        NotificationChannel quiet = new NotificationChannel(QUIET, calls.words(R.string.silent_messages), NotificationManager.IMPORTANCE_LOW);
        manager.createNotificationChannel(quiet);
    }

    /** What the page asked for, answered. */
    static JSONObject state(String permission, String endpoint) {
        return endpoint == null ? Calls.json("permission", permission) : Calls.json("permission", permission, "endpoint", endpoint);
    }
}
