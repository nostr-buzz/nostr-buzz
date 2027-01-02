package buzz.nostr.app;
import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.telecom.Connection;
import android.telecom.DisconnectCause;
import android.telecom.PhoneAccount;
import android.telecom.PhoneAccountHandle;
import android.telecom.TelecomManager;

import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.function.Consumer;

/**
 * Rings for calls and keeps them in the phone's call list. The call itself happens in the page.
 * Used on the main thread only. Needs Android 9: older phones get a plain notification.
 */
final class Calls {
    static final class Call {
        String id;
        /** Null while only the page can tell who it is. */
        String peer;
        /** The gift wrap that brought the call, which the page can open at once. */
        String wrap;
        boolean out;
        boolean video;
        /** The name of the group that is being called, or empty. */
        String group = "";
        /** Picked up here, whether or not the page has connected yet. */
        boolean answered;
        boolean active;
        long activeAt;
        long answeredAt;
        /** What the ringing screen knows it by, since before the page said who it is. */
        String alias;
        /** Only a test of the ringing. */
        boolean test;
        /** The phone rings for it now, or did. */
        boolean rung;
        /** Answered without unlocking the phone. */
        boolean overLock;
        /** The page has this call too, so it can be told what the user chose. */
        boolean inPage;
        long heardAt;
        CallLine.Line line;
    }

    private static final int RINGING = 1;
    static final long RING_MS = 45_000;
    private static final long JUST_MS = 10_000;
    private static final long LONGEST_CALL_MS = 6 * 60 * 60 * 1000;
    private static final long SILENT_PAGE_MS = 60_000;
    /** An answered call that has not begun by then doesn't keep the next one from ringing. */
    private static final long STUCK_MS = 20_000;
    private static final String LOUD = "calls";
    private static final String QUIET = "calls-silent";
    private static final String MISSED = "missed";

    @SuppressLint("StaticFieldLeak") // The application's context.
    private static Calls instance;

    static synchronized Calls of(Context context) {
        if (instance == null) instance = new Calls(context.getApplicationContext());
        return instance;
    }

    private final Context context;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final NotificationManager notifications;
    private final People people;
    final Notices notices;
    final Update update;
    /** Calls that are over, by id, with whether the user declined them here: news can arrive late or twice. */
    private final Map<String, Boolean> over = new LinkedHashMap<>();
    private Call call;
    private long pageEndedAt;
    private Activity screen;
    private PowerManager.WakeLock nearEar;
    /** Where the page starts for the call that was just answered. */
    private Uri starting;

    private Calls(Context context) {
        this.context = context;
        notifications = context.getSystemService(NotificationManager.class);
        people = new People(context);
        notices = new Notices(context, this);
        update = new Update(context, this);
    }

    Call current() { return call; }

    void later(Runnable work, long ms) { main.postDelayed(work, ms); }
    void onMain(Consumer<Calls> work) { main.post(() -> work.accept(this)); }

    static boolean supported(Context context) {
        return Build.VERSION.SDK_INT >= 28 && !FirebaseApp.getApps(context).isEmpty();
    }

    /* ---------------------------------- the page --------------------------------- */

    boolean send(JSONObject message) {
        MainActivity open = MainActivity.current();
        return open != null && open.page.send(message);
    }

    /** Where the push server reaches this phone for a call. */
    void sendAddress() {
        if (!supported(context)) return;
        if (!notices.allowed()) {
            send(json("type", "address"));
            return;
        }
        FirebaseMessaging.getInstance().getToken().addOnSuccessListener(address -> {
            if (send(json("type", "address", "address", address))) people.address(address);
        });
    }

    /** Google gave this phone another address. With the page closed, no one else would tell the server. */
    void moved(String address) {
        String before = people.address();
        if (!before.isEmpty() && !before.equals(address)) Net.post(people.server() + "/call-address", json("from", before, "to", address));
        people.address(address);
        sendAddress();
    }

    /** Until the server hears this, it sends the call again. */
    private void seen(Map<String, String> data, String result) {
        if (data.containsKey("offer")) report(data.get("id"), result);
    }

    /** The server passes it on to the caller, who sees the phone ring or that the call was declined. */
    private void report(String wrap, String result) {
        if (wrap != null && !people.address().isEmpty()) {
            Net.post(people.server() + "/call-seen", json("address", people.address(), "id", wrap, "result", result));
        }
    }

    /** The page closed, and its call with it. */
    void pageGone() {
        if (call != null && call.inPage) end(DisconnectCause.OTHER, false);
    }

    /** Something about the call changed that the window or its cover shows. */
    private void changed() {
        MainActivity open = MainActivity.current();
        if (open != null) open.callChanged();
    }

    void language(String language) { people.speak(language); }
    boolean sound() { return people.sound(); }

    void fromPage(JSONObject message) {
        switch (message.optString("do")) {
            case "people":
                people.replace(message);
                break;
            case "nobody":
                people.replace(null);
                sendAddress();
                break;
            case "hello":
                people.server(message.optString("server"));
                sendAddress();
                break;
            case "route":
                if (call != null && call.line != null && Build.VERSION.SDK_INT >= 28) call.line.route(message.optString("to"));
                break;
            case "call":
                if (Build.VERSION.SDK_INT >= 28) pageCall(message);
                break;
            default:
        }
    }

    private void pageCall(JSONObject message) {
        String id = message.optString("id");
        String state = message.optString("state");
        boolean ringing = state.equals("ringing");
        if (state.equals("ended")) {
            if (call == null || !call.id.equals(id)) {
                forget(id, false);
                return;
            }
            String outcome = message.optString("outcome");
            end(outcome.equals("declined") && !call.out ? DisconnectCause.REJECTED
                : outcome.equals("missed") && !call.out ? DisconnectCause.MISSED
                : outcome.equals("elsewhere") ? DisconnectCause.ANSWERED_ELSEWHERE : DisconnectCause.LOCAL, outcome.equals("missed") && !call.out && !seen());
            return;
        }
        // Back from hold: it was over here only because the other call took its place.
        if (message.optBoolean("resumed") && state.equals("active") && !Boolean.TRUE.equals(over.get(id))) over.remove(id);
        if (over.containsKey(id)) {
            // Declined on the lock screen before the page was there to say so.
            if (ringing && Boolean.TRUE.equals(over.get(id))) choose("decline", id, message.optString("peer"));
            return;
        }
        if (nameless() && ringing && !message.optBoolean("out")) named(id, message.optString("peer"), message.optBoolean("video"));
        if (call != null && !call.id.equals(id)) end(DisconnectCause.OTHER, false);
        if (call == null) {
            Call next = new Call();
            next.id = id;
            next.peer = message.optString("peer");
            next.out = message.optBoolean("out");
            next.video = message.optBoolean("video");
            begin(next);
        }
        call.inPage = true;
        call.heardAt = System.currentTimeMillis();
        main.removeCallbacks(listen);
        main.postDelayed(listen, SILENT_PAGE_MS);
        if (ringing && !call.out) {
            if (call.answered) choose("answer", id, call.peer);
            else if (message.optBoolean("visible") && seen()) {
                call.rung = false;
                hideRinging();
            } else {
                // Behind other apps the page may hear of the call before Google does. It leaves the ringing to the phone.
                ring(call, RING_MS);
            }
        } else if (state.equals("active") && !call.active) {
            call.answered = call.active = true;
            call.activeAt = System.currentTimeMillis();
            hideRinging();
            changed();
            if (call.line != null) call.line.setActive();
        }
    }

    /* ------------------------------ without a name ------------------------------- */

    /** The caller's app can't make a note this phone can read, or this is a test. The page finds out who it is. */
    boolean ringNameless(boolean test, Map<String, String> data) {
        if (Build.VERSION.SDK_INT < 28) return false;
        String wrap = data.get("id");
        if (wrap != null && over.containsKey(wrap)) {
            seen(data, "silent");
            return true;
        }
        if (stuck()) end(DisconnectCause.OTHER, false);
        // The page has it already, or just had it.
        if (call != null || !test && System.currentTimeMillis() - pageEndedAt < JUST_MS) {
            seen(data, call == null ? "silent" : call.wrap != null && !call.wrap.equals(wrap) && !inCall() ? "busy" : "rang");
            return true;
        }
        Call next = new Call();
        next.id = "nameless-" + System.currentTimeMillis();
        next.test = test;
        next.wrap = wrap;
        call = next;
        ring(next, test ? RING_MS / 3 : RING_MS);
        seen(data, rings());
        return true;
    }

    private String rings() { return !notices.allowed() ? "blocked" : people.sound() ? "rang" : "quiet"; }

    private boolean inCall() { return call != null && call.inPage && call.active; }

    private boolean nameless() { return call != null && call.peer == null && !call.test; }

    private void named(String id, String peer, boolean video) {
        call.alias = call.id;
        call.id = id;
        call.peer = peer;
        call.video = video;
        // Shown again, with the name.
        call.rung = false;
        begin(call);
    }

    /** An old call that never got going, or a test, doesn't keep the next one from ringing. */
    private boolean stuck() {
        return call != null && (call.test || call.answered && !call.active && System.currentTimeMillis() - call.answeredAt > STUCK_MS);
    }

    private void choose(String action, String id, String peer) {
        send(json("type", action, "me", people.me(), "peer", peer, "id", id));
    }

    /** The page went away in the middle of a call. */
    private final Runnable listen = () -> {
        if (call != null && call.inPage) end(DisconnectCause.OTHER, false);
    };

    /* --------------------------------- the server -------------------------------- */

    void fromServer(Map<String, String> data) {
        if (Build.VERSION.SDK_INT < 28) return;
        People.News news = people.open(data.get("ring"), data.get("at"), data.get("until"));
        if (news == null) {
            boolean offer = data.containsKey("offer");
            if (offer && people.strangers()) {
                ringNameless(false, data);
                return;
            }
            // The stranger gave up, or another device answered. Only the page could read which.
            if (!offer && nameless() && !call.answered) end(DisconnectCause.MISSED, true);
            seen(data, "unknown");
            return;
        }
        if (!news.phase.equals("offer")) {
            if (call == null || !call.id.equals(news.id)) forget(news.id, false);
            // This phone's own answer comes back too.
            else if (!call.answered) {
                end(news.phase.equals("answer") ? DisconnectCause.ANSWERED_ELSEWHERE
                    : news.phase.equals("decline") ? DisconnectCause.REJECTED : DisconnectCause.MISSED, news.phase.equals("end") && !news.fromMe);
            }
            return;
        }
        if (over.containsKey(news.id) || people.muted(news.peer) || people.groupMuted(news.group)) {
            seen(data, "silent");
            return;
        }
        if (nameless() && !call.answered) end(DisconnectCause.OTHER, false);
        if (call != null && !call.id.equals(news.id)) {
            // In the middle of a call, the page shows who else is calling.
            if (inCall()) {
                seen(data, "rang");
                return;
            }
            if (!stuck()) {
                missed(news.peer);
                seen(data, "busy");
                return;
            }
            end(DisconnectCause.OTHER, false);
        }
        if (call != null) {
            if (call.wrap == null) call.wrap = data.get("id");
            seen(data, "rang");
            return;
        }
        long sent = number(data.get("now"));
        long left = number(data.get("until")) * 1000 - sent;
        // Time on the way, unless this phone's clock is plainly wrong.
        long late = System.currentTimeMillis() - sent;
        if (late > 0 && late < RING_MS) left -= late;
        if (left <= 0) {
            seen(data, "late");
            return;
        }
        Call next = new Call();
        next.id = news.id;
        next.peer = news.peer;
        next.wrap = data.get("id");
        next.video = news.video;
        next.group = people.groupName(news.group);
        begin(next);
        ring(next, Math.min(left, RING_MS));
        seen(data, rings());
    }

    private void ring(Call next, long forMs) {
        if (next.rung) return;
        next.rung = true;
        showRinging(next, people.sound(), forMs);
        main.postDelayed(() -> {
            if (call == next && next.rung && !next.answered) end(DisconnectCause.MISSED, !next.test);
        }, forMs);
    }

    /** The user is looking at the page, which shows everything itself. */
    private static boolean seen() {
        MainActivity open = MainActivity.current();
        return open != null && open.visible();
    }

    private static long number(String text) {
        try {
            return Long.parseLong(text);
        } catch (NumberFormatException none) {
            return 0;
        }
    }

    /* ---------------------------------- the user --------------------------------- */

    Call ringing(String id) {
        return call != null && !call.out && !call.answered && (call.id.equals(id) || id.equals(call.alias)) ? call : null;
    }

    void openCall(Call answered) {
        context.startActivity(CallActivity.intent(context, answered.id, true));
    }

    /** Whether this call can be taken with the phone locked: nothing to see, and nothing left to ask. */
    boolean canTalkLocked(Call ringing) {
        return !ringing.video && ringing.peer != null && !people.locked() && context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    boolean starts(Uri link) {
        boolean now = link.equals(starting);
        starting = null;
        return now;
    }

    void answer(Activity from, Call answered, boolean overLock) {
        if (call != answered || answered.answered) return;
        answered.answered = true;
        answered.answeredAt = System.currentTimeMillis();
        answered.overLock = overLock;
        hideRinging();
        if (answered.test) {
            end(DisconnectCause.LOCAL, false);
            from.startActivity(new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return;
        }
        main.postDelayed(() -> {
            if (call == answered && !answered.active) end(DisconnectCause.ERROR, false);
        }, SILENT_PAGE_MS);
        Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (answered.inPage) {
            // Already ringing in there: loading it again would drop the call.
            choose("answer", answered.id, answered.peer);
        } else {
            // Without a name the page finds the call by itself, once it is open.
            // The page tells when it has the call, and is told then that it was answered (pageCall).
            starting = answered.peer == null ? Page.HOME : chat(answered.peer);
            if (answered.wrap != null) starting = starting.buildUpon().appendQueryParameter("callWrap", answered.wrap).build();
            open.setAction(Intent.ACTION_VIEW).setData(starting);
        }
        // Before it opens: Android asks then whether it may show over the lock screen.
        changed();
        from.startActivity(open);
    }

    void decline(String id) {
        Call declined = ringing(id);
        if (declined == null) return;
        report(declined.wrap, "declined");
        if (declined.inPage) choose("decline", declined.id, declined.peer);
        end(DisconnectCause.REJECTED, false);
        forget(declined.id, !declined.inPage);
    }

    void hangUp(Call ended) {
        if (call != ended) return;
        if (!ended.answered && !ended.out) {
            decline(ended.id);
            return;
        }
        if (ended.inPage) choose("hangup", ended.id, ended.peer);
        // Answered, but given up before the page had it: nobody else tells the caller.
        else report(ended.wrap, "declined");
        end(DisconnectCause.LOCAL, false);
        if (!ended.inPage) forget(ended.id, true);
    }

    /* ------------------------------------ sound ---------------------------------- */

    /** Where the call sounds now, and where it could, for the page's speaker button. */
    void sounds(Call from, String route, String routes) {
        if (call != from) return;
        near(route.equals("earpiece"));
        send(json("type", "audio", "id", from.id, "route", route, "routes", routes));
    }

    /** At the ear the screen goes dark, so the cheek presses nothing. */
    private void near(boolean ear) {
        if (ear == (nearEar != null)) return;
        if (!ear) {
            nearEar.release(PowerManager.RELEASE_FLAG_WAIT_FOR_NO_PROXIMITY);
            nearEar = null;
            return;
        }
        PowerManager power = context.getSystemService(PowerManager.class);
        if (!power.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK)) return;
        nearEar = power.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "nostr.buzz:call");
        nearEar.acquire(LONGEST_CALL_MS);
    }

    private static Uri chat(String peer) { return Uri.parse("https://nostr.buzz/chat/" + Npub.of(peer)); }

    void watch(Activity activity) { screen = activity; }
    void unwatch(Activity activity) { if (screen == activity) screen = null; }

    /* ------------------------------ the phone's list ----------------------------- */

    @SuppressLint("MissingPermission") // MANAGE_OWN_CALLS is enough for an app's own calls.
    private void begin(Call next) {
        call = next;
        if (Build.VERSION.SDK_INT < 28) return;
        TelecomManager telecom = context.getSystemService(TelecomManager.class);
        PhoneAccountHandle account = new PhoneAccountHandle(new ComponentName(context, CallLine.class), "nostr.buzz");
        Bundle list = new Bundle();
        list.putBoolean(PhoneAccount.EXTRA_LOG_SELF_MANAGED_CALLS, true);
        Bundle extras = new Bundle();
        try {
            telecom.registerPhoneAccount(PhoneAccount.builder(account, "nostr.buzz")
                .setCapabilities(PhoneAccount.CAPABILITY_SELF_MANAGED)
                .setSupportedUriSchemes(Collections.singletonList(PhoneAccount.SCHEME_SIP))
                .setIcon(Icon.createWithResource(context, R.mipmap.ic_launcher))
                .setExtras(list).build());
            if (next.out) {
                extras.putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, account);
                telecom.placeCall(address(next), extras);
            } else {
                extras.putParcelable(TelecomManager.EXTRA_INCOMING_CALL_ADDRESS, address(next));
                telecom.addNewIncomingCall(account, extras);
            }
        } catch (RuntimeException refused) {
            // A phone without calls, a tablet say. It still rings.
        }
    }

    private Uri address(Call call) {
        return Uri.fromParts(PhoneAccount.SCHEME_SIP, people.listed(call.peer), null);
    }

    /** The phone took the call that just began. The page ended it already when there is none. */
    Connection connect(boolean out) {
        if (Build.VERSION.SDK_INT < 28 || call == null || call.out != out || call.line != null) {
            return Connection.createCanceledConnection();
        }
        call.line = new CallLine.Line(this, call, address(call), name(call));
        if (call.active) call.line.setActive();
        return call.line;
    }

    private void end(int cause, boolean tell) {
        Call ended = call;
        if (ended == null) return;
        call = null;
        if (ended.inPage) pageEndedAt = System.currentTimeMillis();
        near(false);
        main.removeCallbacks(listen);
        forget(ended.id, false);
        if (ended.peer == null && ended.wrap != null) forget(ended.wrap, false);
        hideRinging();
        if (ended.line != null && Build.VERSION.SDK_INT >= 28) ended.line.end(cause);
        if (tell) missed(ended.peer);
        changed();
    }

    private void forget(String id, boolean declined) {
        // Declined stays declined, whatever news follow.
        over.put(id, declined || Boolean.TRUE.equals(over.get(id)));
        if (over.size() > 100) over.remove(over.keySet().iterator().next());
    }

    /* -------------------------------- notifications ------------------------------ */

    String name(Call call) {
        if (call.peer == null) return "nostr.buzz";
        return people.name(call.peer) + (call.group.isEmpty() ? "" : " · " + call.group);
    }

    String kind(Call call) {
        return words(call.test ? R.string.test_call : call.peer == null ? R.string.incoming_call : call.video ? R.string.video_call : R.string.voice_call);
    }

    /** A text in the page's language, which can differ from the phone's. */
    String words(int id) {
        Configuration configuration = new Configuration(context.getResources().getConfiguration());
        configuration.setLocale(Locale.forLanguageTag(people.language()));
        return context.createConfigurationContext(configuration).getString(id);
    }

    void silence(Call silenced) {
        if (call == silenced && !silenced.answered) showRinging(silenced, false, RING_MS);
    }

    private void showRinging(Call ringing, boolean sound, long forMs) {
        if (Build.VERSION.SDK_INT < 28) return;
        channels();
        PendingIntent screen = open(CallActivity.intent(context, ringing.id, false), 1);
        PendingIntent answer = open(CallActivity.intent(context, ringing.id, true), 2);
        PendingIntent decline = PendingIntent.getBroadcast(context, 3,
            new Intent(context, DeclineReceiver.class).putExtra(CallActivity.CALL, ringing.id), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = new Notification.Builder(context, sound ? LOUD : QUIET)
            .setSmallIcon(R.drawable.notification)
            .setContentTitle(name(ringing))
            .setContentText(kind(ringing))
            .setCategory(Notification.CATEGORY_CALL)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setTimeoutAfter(forMs)
            .setContentIntent(screen)
            .setFullScreenIntent(screen, true);
        if (Build.VERSION.SDK_INT >= 31) {
            Person caller = new Person.Builder().setName(name(ringing)).setImportant(true).build();
            builder.setStyle(Notification.CallStyle.forIncomingCall(caller, decline, answer).setIsVideo(ringing.video));
        } else {
            builder.addAction(new Notification.Action.Builder(null, words(R.string.decline), decline).build())
                .addAction(new Notification.Action.Builder(null, words(R.string.answer), answer).build());
        }
        Notification notification = builder.build();
        notification.flags |= Notification.FLAG_INSISTENT;
        notifications.cancel(RINGING);
        notifications.notify(RINGING, notification);
    }

    private void hideRinging() {
        notifications.cancel(RINGING);
        if (screen != null) screen.finish();
    }

    private void missed(String peer) {
        if (Build.VERSION.SDK_INT < 28) return;
        channels();
        notifications.notify(peer == null ? "missed" : peer, 0, new Notification.Builder(context, MISSED)
            .setSmallIcon(R.drawable.notification)
            .setContentTitle(peer == null ? "nostr.buzz" : people.name(peer))
            .setContentText(words(R.string.missed_call))
            .setCategory(Build.VERSION.SDK_INT >= 31 ? Notification.CATEGORY_MISSED_CALL : Notification.CATEGORY_CALL)
            .setAutoCancel(true)
            .setContentIntent(open(new Intent(Intent.ACTION_VIEW, peer == null ? Page.HOME : chat(peer), context, MainActivity.class), 4))
            .build());
    }

    private PendingIntent open(Intent intent, int number) {
        return PendingIntent.getActivity(context, number, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** Where a call without a name rings (Notices). */
    String channel() { return sound() ? LOUD : QUIET; }

    void channels() {
        if (Build.VERSION.SDK_INT < 26) return;
        long[] buzz = {0, 1000, 1000};
        NotificationChannel loud = new NotificationChannel(LOUD, words(R.string.calls), NotificationManager.IMPORTANCE_HIGH);
        loud.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        loud.setVibrationPattern(buzz);
        loud.enableVibration(true);
        NotificationChannel quiet = new NotificationChannel(QUIET, words(R.string.silent_calls), NotificationManager.IMPORTANCE_HIGH);
        quiet.setSound(null, null);
        quiet.enableVibration(false);
        NotificationChannel missed = new NotificationChannel(MISSED, words(R.string.missed_calls), NotificationManager.IMPORTANCE_DEFAULT);
        notifications.createNotificationChannels(java.util.Arrays.asList(loud, quiet, missed));
    }

    static JSONObject json(Object... pairs) {
        JSONObject json = new JSONObject();
        try {
            for (int i = 0; i < pairs.length; i += 2) json.put((String) pairs[i], pairs[i + 1]);
        } catch (JSONException never) {
            throw new IllegalStateException(never);
        }
        return json;
    }
}
