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
        private CallAudioState audio;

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

        // A voice call starts at the ear, a video call out loud. Headphones stay chosen.
        @Override
        public void onCallAudioStateChanged(CallAudioState state) {
            boolean first = audio == null;
            audio = state;
            if (first && call.video && state.getRoute() == CallAudioState.ROUTE_EARPIECE) setAudioRoute(CallAudioState.ROUTE_SPEAKER);
            tell();
        }

        @Override public void onStateChanged(int state) { tell(); }

        void route(String to) {
            if (audio == null || to.isEmpty()) {
                tell();
                return;
            }
            int wanted = to.equals("speaker") ? CallAudioState.ROUTE_SPEAKER : to.equals("bluetooth") ? CallAudioState.ROUTE_BLUETOOTH : CallAudioState.ROUTE_WIRED_OR_EARPIECE;
            setAudioRoute(wanted);
        }

        private void tell() {
            if (audio == null || getState() != STATE_ACTIVE && getState() != STATE_DIALING) return;
            int can = audio.getSupportedRouteMask();
            StringBuilder routes = new StringBuilder();
            for (int route : new int[] {CallAudioState.ROUTE_EARPIECE, CallAudioState.ROUTE_WIRED_HEADSET, CallAudioState.ROUTE_BLUETOOTH, CallAudioState.ROUTE_SPEAKER}) {
                if ((can & route) != 0) routes.append(routes.length() == 0 ? "" : ",").append(name(route));
            }
            calls.sounds(call, name(audio.getRoute()), routes.toString());
        }

        private static String name(int route) {
            return route == CallAudioState.ROUTE_SPEAKER ? "speaker" : route == CallAudioState.ROUTE_BLUETOOTH ? "bluetooth"
                : route == CallAudioState.ROUTE_WIRED_HEADSET ? "wired" : "earpiece";
        }

        @Override public void onShowIncomingCallUi() { }
        @Override public void onSilence() { calls.silence(call); }
        @Override public void onAnswer() { calls.openCall(call); }
        @Override public void onReject() { calls.decline(call.id); }
        @Override public void onDisconnect() { calls.hangUp(call); }
        @Override public void onAbort() { calls.hangUp(call); }
    }
}
