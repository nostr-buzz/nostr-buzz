package buzz.nostr.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.function.Consumer;

/** What a phone needs so that calls always ring and connect, asked for once, one after the other. */
final class Ready {
    /** Their phones stop apps in the background unless the user turns on a switch no app can read. */
    private static final List<String> STRICT = Arrays.asList("xiaomi", "redmi", "poco", "oppo", "realme", "oneplus", "vivo", "iqoo", "huawei", "honor", "meizu", "tecno", "infinix", "itel");

    private final MainActivity activity;

    Ready(MainActivity activity) { this.activity = activity; }

    private boolean fullScreen() {
        return Build.VERSION.SDK_INT < 34 || activity.getSystemService(NotificationManager.class).canUseFullScreenIntent();
    }

    /** Google's messages come at once to an app that Android doesn't put to sleep. */
    private boolean awake() {
        return ((PowerManager) activity.getSystemService(Context.POWER_SERVICE)).isIgnoringBatteryOptimizations(activity.getPackageName());
    }

    JSONObject state() {
        return Calls.json(
            "notifications", activity.calls.notices.allowed(),
            "microphone", activity.has(Manifest.permission.RECORD_AUDIO),
            "camera", activity.has(Manifest.permission.CAMERA),
            "fullScreen", fullScreen(),
            "battery", awake(),
            "strict", STRICT.contains(Build.MANUFACTURER.toLowerCase(Locale.ROOT)));
    }

    void prepare(Consumer<JSONObject> done) {
        List<String> missing = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 33) missing.add(Manifest.permission.POST_NOTIFICATIONS);
        missing.add(Manifest.permission.RECORD_AUDIO);
        missing.add(Manifest.permission.CAMERA);
        missing.removeIf(activity::has);
        if (missing.isEmpty()) {
            system(done);
            return;
        }
        activity.ask(all -> {
            activity.calls.notices.asked();
            activity.calls.sendAddress();
            // Refused for good: Android shows no question any more, only its own settings help.
            if (!all && missing.stream().noneMatch(permission -> activity.has(permission) || activity.shouldShowRequestPermissionRationale(permission))) {
                settings(done);
                return;
            }
            system(done);
        }, missing.toArray(new String[0]));
    }

    @SuppressLint("BatteryLife") // A calling app is what this is for.
    private void system(Consumer<JSONObject> done) {
        Uri app = Uri.fromParts("package", activity.getPackageName(), null);
        Runnable last = () -> {
            if (Build.VERSION.SDK_INT >= 34 && !fullScreen()) {
                activity.visit(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, app), () -> done.accept(state()));
            } else {
                done.accept(state());
            }
        };
        if (awake()) last.run();
        else activity.visit(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, app), last);
    }

    /** The app's page in the phone's settings: permissions, and the switches of strict makers. */
    void settings(Consumer<JSONObject> done) {
        activity.visit(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", activity.getPackageName(), null)), () -> done.accept(state()));
    }
}
