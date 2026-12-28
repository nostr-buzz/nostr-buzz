package buzz.nostr.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** "Decline" on the notification. */
public class DeclineReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        Calls.of(context).decline(intent.getStringExtra(CallActivity.CALL));
    }
}
