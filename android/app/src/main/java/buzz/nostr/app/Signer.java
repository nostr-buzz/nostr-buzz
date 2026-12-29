package buzz.nostr.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ResolveInfo;
import android.database.Cursor;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/**
 * Asks a signer app on the phone, such as Amber, to sign and decrypt for the page (NIP-55), so the
 * account's key never comes here. First quietly, which works for what the user always allows there;
 * otherwise the signer app comes up, for one question at a time.
 */
final class Signer {
    static final int NUMBER = 78;
    private static final List<String> TYPES = Arrays.asList("get_public_key", "sign_event", "nip04_encrypt", "nip04_decrypt", "nip44_encrypt", "nip44_decrypt");
    /** After a refusal, what the page asks for by itself waits this long before it brings the signer app up again. */
    private static final long QUIET_MS = 60_000;

    private static final class Question {
        String type;
        String app;
        JSONObject message;
        Consumer<JSONObject> done;
    }

    private final MainActivity activity;
    private final Handler main = new Handler(Looper.getMainLooper());
    /** Signers answer slowly, and the screen must not wait for them. */
    private final ExecutorService work = Executors.newSingleThreadExecutor();
    private final ArrayDeque<Question> questions = new ArrayDeque<>();
    private long refusedAt = -QUIET_MS;

    Signer(MainActivity activity) { this.activity = activity; }

    void close() { work.shutdownNow(); }

    private static Intent intent(String payload) {
        return new Intent(Intent.ACTION_VIEW, Uri.parse("nostrsigner:" + payload));
    }

    private List<ResolveInfo> apps() {
        return activity.getPackageManager().queryIntentActivities(intent("").addCategory(Intent.CATEGORY_BROWSABLE), 0);
    }

    boolean there() { return !apps().isEmpty(); }

    void ask(JSONObject message, Consumer<JSONObject> done) {
        Question question = new Question();
        question.type = message.optString("type");
        question.app = message.optString("app");
        question.message = message;
        question.done = done;
        boolean first = "get_public_key".equals(question.type);
        // Only an app that calls itself a signer is asked, whatever the page says.
        boolean known = first || apps().stream().anyMatch(app -> app.activityInfo.packageName.equals(question.app));
        if (!TYPES.contains(question.type) || !known) {
            done.accept(new JSONObject());
            return;
        }
        if (first) {
            bringUp(question);
            return;
        }
        work.execute(() -> {
            JSONObject answer = quietly(question);
            main.post(() -> {
                if (answer != null) done.accept(answer);
                else bringUp(question);
            });
        });
    }

    /** Null when the signer app wants to ask the user. */
    private JSONObject quietly(Question question) {
        Uri place = Uri.parse("content://" + question.app + "." + question.type.toUpperCase(Locale.ROOT));
        String[] about = {question.message.optString("payload"), question.message.optString("pubkey"), question.message.optString("user")};
        try (Cursor row = activity.getContentResolver().query(place, about, null, null, null)) {
            if (row == null) return null;
            if (row.getColumnIndex("rejected") >= 0) return Calls.json("rejected", true);
            if (!row.moveToFirst()) return null;
            String result = column(row, "result");
            if (result == null) result = column(row, "signature");
            return result == null ? null : Calls.json("result", result, "event", column(row, "event"));
        } catch (RuntimeException broken) {
            return null;
        }
    }

    private static String column(Cursor row, String name) {
        int at = row.getColumnIndex(name);
        return at < 0 ? null : row.getString(at);
    }

    private boolean quiet(Question question) {
        return question.message.optBoolean("background") && SystemClock.elapsedRealtime() - refusedAt < QUIET_MS;
    }

    private void bringUp(Question question) {
        if (quiet(question)) {
            question.done.accept(Calls.json("rejected", true));
            return;
        }
        questions.add(question);
        if (questions.size() == 1) next();
    }

    private void next() {
        for (Question question; (question = questions.peek()) != null; ) {
            JSONObject message = question.message;
            if (!quiet(question) && !activity.covered() && activity.visible()) {
                Intent intent = intent(message.optString("payload")).putExtra("type", question.type);
                if (!question.app.isEmpty()) intent.setPackage(question.app);
                for (String[] extra : new String[][] {{"pubkey", "pubkey"}, {"pubKey", "pubkey"}, {"current_user", "user"}, {"permissions", "permissions"}}) {
                    String value = message.optString(extra[1]);
                    if (!value.isEmpty()) intent.putExtra(extra[0], value);
                }
                try {
                    activity.startActivityForResult(intent, NUMBER);
                    return;
                } catch (ActivityNotFoundException | SecurityException nothing) {
                    // No such app any more.
                }
            }
            questions.remove();
            question.done.accept(new JSONObject());
        }
    }

    void result(boolean worked, Intent data) {
        Question question = questions.poll();
        if (question == null) return;
        JSONObject answer;
        if (!worked || data == null || data.getBooleanExtra("rejected", false)) {
            refusedAt = SystemClock.elapsedRealtime();
            answer = Calls.json("rejected", true);
        } else {
            String result = data.getStringExtra("result");
            if (result == null) result = data.getStringExtra("signature");
            answer = Calls.json("result", result, "event", data.getStringExtra("event"), "app", data.getStringExtra("package"));
        }
        question.done.accept(answer);
        // The next one once our window is back in front.
        main.postDelayed(this::next, 300);
    }
}
