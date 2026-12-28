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
        if (call != null && call.id.equals(intent.getStringExtra(CallActivity.CALL))) calls.hangUp(call);
    }
}
