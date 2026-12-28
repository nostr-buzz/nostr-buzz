package buzz.nostr.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.widget.TextView;

import java.util.Locale;

/** Someone is calling: shown over the lock screen. Answering opens the page, which makes the call. */
public class CallActivity extends Activity {
    static final String CALL = "call";
    static final String ANSWER = "answer";

    static Intent intent(Context context, String id, boolean answer) {
        return new Intent(context, CallActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION)
            .putExtra(CALL, id).putExtra(ANSWER, answer);
    }

    private Calls calls;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        calls = Calls.of(this);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        show(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        show(intent);
    }

    private void show(Intent intent) {
        Calls.Call call = calls.ringing(intent.getStringExtra(CALL));
        if (call == null) {
            finish();
            return;
        }
        calls.watch(this);
        setContentView(R.layout.call);
        String name = calls.name(call);
        ((TextView) findViewById(R.id.initial)).setText(name.substring(0, name.offsetByCodePoints(0, 1)).toUpperCase(Locale.ROOT));
        ((TextView) findViewById(R.id.name)).setText(name);
        ((TextView) findViewById(R.id.kind)).setText(calls.words(call.video ? R.string.video_call : R.string.voice_call));
        ((TextView) findViewById(R.id.decline_label)).setText(calls.words(R.string.decline));
        ((TextView) findViewById(R.id.answer_label)).setText(calls.words(R.string.answer));
        findViewById(R.id.decline).setContentDescription(calls.words(R.string.decline));
        findViewById(R.id.answer).setContentDescription(calls.words(R.string.answer));
        findViewById(R.id.decline).setOnClickListener(view -> calls.decline(call.id));
        findViewById(R.id.answer).setOnClickListener(view -> answer(call));
        if (intent.getBooleanExtra(ANSWER, false)) answer(call);
    }

    /** A voice call goes on over the lock screen. Anything that needs the page itself unlocks the phone first. */
    private void answer(Calls.Call call) {
        KeyguardManager keyguard = getSystemService(KeyguardManager.class);
        boolean locked = keyguard.isKeyguardLocked();
        if (Build.VERSION.SDK_INT < 26 || !locked || calls.canTalkLocked(call)) {
            calls.answer(this, call, locked);
            finish();
            return;
        }
        calls.silence(call);
        keyguard.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
            @Override
            public void onDismissSucceeded() {
                calls.answer(CallActivity.this, call, false);
                finish();
            }
        });
    }

    @Override
    protected void onDestroy() {
        calls.unwatch(this);
        super.onDestroy();
    }
}
