package buzz.nostr.app;

import android.net.Uri;
import android.telecom.CallAudioState;
import android.telecom.Connection;
import android.telecom.ConnectionRequest;
import android.telecom.ConnectionService;
import android.telecom.DisconnectCause;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;

import androidx.annotation.RequiresApi;

/** The phone's own side of a call: it keeps the call list, and knows a call is on. */
@RequiresApi(28)
public class CallLine extends ConnectionService {
    @Override
    public Connection onCreateIncomingConnection(PhoneAccountHandle account, ConnectionRequest request) {
        return Calls.of(this).connect(false);
    }

    @Override
    public Connection onCreateOutgoingConnection(PhoneAccountHandle account, ConnectionRequest request) {
        return Calls.of(this).connect(true);
    }

    /** One call. The page makes it; this only follows. */
    static final class Line extends Connection {
        private final Calls calls;
        final Calls.Call call;
        private boolean routed;

        Line(Calls calls, Calls.Call call, Uri address, String name) {
            this.calls = calls;
            this.call = call;
            setConnectionProperties(PROPERTY_SELF_MANAGED);
            setAudioModeIsVoip(true);
            setAddress(address, TelecomManager.PRESENTATION_ALLOWED);
            setCallerDisplayName(name, TelecomManager.PRESENTATION_ALLOWED);
            if (call.out) setDialing(); else setRinging();
        }

        void end(int cause) {
            setDisconnected(new DisconnectCause(cause));
            destroy();
        }

        // The page plays the call out loud, as it does in the browser. Headphones stay chosen.
        @Override
        public void onCallAudioStateChanged(CallAudioState state) {
            if (routed) return;
            routed = true;
            if (state.getRoute() == CallAudioState.ROUTE_EARPIECE) setAudioRoute(CallAudioState.ROUTE_SPEAKER);
        }

        @Override public void onShowIncomingCallUi() { }
        @Override public void onSilence() { calls.silence(call); }
        @Override public void onAnswer() { calls.openCall(call); }
        @Override public void onReject() { calls.decline(call.id); }
        @Override public void onDisconnect() { calls.hangUp(call); }
        @Override public void onAbort() { calls.hangUp(call); }
    }
}
