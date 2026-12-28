package buzz.nostr.app;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** News from the push server (push-server/fcm.js), also with the app closed. */
public class CallMessages extends FirebaseMessagingService {
    @Override
    public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        CountDownLatch done = new CountDownLatch(1);
        Calls.of(this).onMain(calls -> {
            try {
                if (data.containsKey("say")) calls.notices.show(data); else calls.fromServer(data);
            } finally {
                done.countDown();
            }
        });
        try {
            // Android may put the phone back to sleep as soon as this returns.
            done.await(8, TimeUnit.SECONDS);
            Net.settle();
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
        }
    }

    @Override
    public void onNewToken(String token) {
        Calls.of(this).onMain(calls -> calls.moved(token));
    }
}
