package buzz.nostr.app;

import android.content.ComponentName;
import android.content.Context;
import android.net.Uri;
import android.os.Bundle;

import androidx.browser.customtabs.CustomTabsCallback;
import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsServiceConnection;
import androidx.browser.customtabs.CustomTabsSession;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * Talks with the open page (src/lib/calls/phoneApp.ts). Chrome opens the channel only to
 * nostr.buzz, and only because the site names this app in /.well-known/assetlinks.json.
 */
final class Page extends CustomTabsCallback {
    private static final Uri SITE = Uri.parse("https://nostr.buzz");

    private final Context context;
    private final Calls calls;
    private CustomTabsServiceConnection connection;
    private CustomTabsSession session;
    private boolean ready;

    Page(Context context, Calls calls) {
        this.context = context;
        this.calls = calls;
    }

    /** `number` names the session LauncherActivity shows the page in: the same number is the same session. */
    void connect(String browser, int number) {
        if (browser == null) return;
        session = null;
        ready = false;
        if (connection != null) context.unbindService(connection);
        connection = null;
        CustomTabsServiceConnection next = new CustomTabsServiceConnection() {
            @Override
            public void onCustomTabsServiceConnected(ComponentName name, CustomTabsClient client) {
                // Chrome opens no channel before this.
                client.warmup(0);
                session = client.newSession(Page.this, number);
            }

            @Override
            public void onServiceDisconnected(ComponentName name) {
                session = null;
                ready = false;
            }
        };
        if (CustomTabsClient.bindCustomTabsServicePreservePriority(context, browser, next)) connection = next;
    }

    @Override
    public void onNavigationEvent(int event, Bundle extras) {
        if (event == NAVIGATION_STARTED) ready = false;
        // Every page loaded gets a channel of its own.
        if (event == NAVIGATION_FINISHED && session != null) session.requestPostMessageChannel(SITE, SITE, new Bundle());
    }

    @Override
    public void onMessageChannelReady(Bundle extras) {
        ready = true;
        calls.sendAddress();
    }

    @Override
    public void onPostMessage(String message, Bundle extras) {
        ready = true;
        try {
            calls.fromPage(new JSONObject(message));
        } catch (JSONException broken) {
            // Not ours.
        }
    }

    boolean send(JSONObject message) {
        return ready && session != null && session.postMessage(message.toString(), null) == androidx.browser.customtabs.CustomTabsService.RESULT_SUCCESS;
    }
}
