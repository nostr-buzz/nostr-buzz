package buzz.nostr.app;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/** News from the push server (push-server/fcm.js), also with the app closed. */
public class CallMessages extends FirebaseMessagingService {
    @Override
    public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        Calls.of(this).onMain(calls -> {
            if (data.containsKey("say")) calls.notices.show(data); else calls.fromServer(data);
        });
    }

    @Override
    public void onNewToken(String token) {
        Calls.of(this).onMain(Calls::sendAddress);
    }
}
