package buzz.nostr.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** "Decline" or "Hang up" on a notification. */
public class DeclineReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        Calls calls = Calls.of(context);
        Calls.Call call = calls.current();
        String id = intent.getStringExtra(CallActivity.CALL);
        if (call == null || id == null || !id.equals(call.id) && !id.equals(call.alias)) return;
        calls.hangUp(call);
        // The caller hears of it through the server: Android may stop the app once this is finished.
        PendingResult result = goAsync();
        new Thread(() -> {
            try {
                Net.settle();
            } catch (InterruptedException stopped) {
                Thread.currentThread().interrupt();
            } finally {
                result.finish();
            }
        }).start();
    }
}
