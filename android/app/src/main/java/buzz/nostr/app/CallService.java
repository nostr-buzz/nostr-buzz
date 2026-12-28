package buzz.nostr.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/**
 * Keeps a call or a meeting going behind other apps and with the screen off. Android stops the
 * microphone of an app that is out of sight, unless a notification says that it is on.
 */
public class CallService extends Service {
    private static final int ONGOING = 6;
    private static final String CHANNEL = "ongoing";
    private static final String CAMERA = "camera";

    /** Asked for, but not up yet. Android ends the whole app when such a service is stopped. */
    private static boolean starting;
    private static boolean stopOnceUp;

    static void start(Context context, boolean camera) {
        Intent intent = new Intent(context, CallService.class).putExtra(CAMERA, camera);
        stopOnceUp = false;
        try {
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent); else context.startService(intent);
            starting = true;
        } catch (IllegalStateException tooLate) {
            // Already out of sight: Android no longer lets it begin.
        }
    }

    static void stop(Context context) {
        if (starting) stopOnceUp = true;
        else context.stopService(new Intent(context, CallService.class));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int number) {
        show(intent);
        starting = false;
        if (stopOnceUp) stopSelf();
        return START_NOT_STICKY;
    }

    private void show(Intent intent) {
        Notification notification = notification();
        if (Build.VERSION.SDK_INT < 30) {
            startForeground(ONGOING, notification);
            return;
        }
        int types = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL;
        int wanted = types;
        if (has(Manifest.permission.RECORD_AUDIO)) wanted |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        if (intent != null && intent.getBooleanExtra(CAMERA, false) && has(Manifest.permission.CAMERA)) wanted |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
        try {
            startForeground(ONGOING, notification, wanted);
        } catch (RuntimeException refused) {
            startForeground(ONGOING, notification, types);
        }
    }

    private boolean has(String permission) { return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED; }

    private Notification notification() {
        Calls calls = Calls.of(this);
        Calls.Call call = calls.current();
        PendingIntent open = PendingIntent.getActivity(this, 7, new Intent(this, MainActivity.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder;
        if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel(CHANNEL, calls.words(R.string.ongoing), NotificationManager.IMPORTANCE_LOW));
            builder = new Notification.Builder(this, CHANNEL);
        } else {
            builder = new Notification.Builder(this);
        }
        builder.setSmallIcon(R.drawable.notification)
            .setContentTitle(call == null ? "nostr.buzz" : calls.name(call))
            .setContentText(calls.words(call == null ? R.string.microphone_on : R.string.ongoing))
            .setOngoing(true)
            .setContentIntent(open);
        if (call != null) {
            PendingIntent hangUp = PendingIntent.getBroadcast(this, 8,
                new Intent(this, DeclineReceiver.class).putExtra(CallActivity.CALL, call.id), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            builder.setCategory(Notification.CATEGORY_CALL);
            if (call.activeAt > 0) builder.setWhen(call.activeAt).setShowWhen(true).setUsesChronometer(true);
            if (Build.VERSION.SDK_INT >= 31) {
                builder.setStyle(Notification.CallStyle.forOngoingCall(new Person.Builder().setName(calls.name(call)).setImportant(true).build(), hangUp));
            } else {
                builder.addAction(new Notification.Action.Builder(null, calls.words(R.string.hang_up), hangUp).build());
            }
        }
        return builder.build();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
