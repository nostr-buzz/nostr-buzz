package buzz.nostr.app;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.app.KeyguardManager;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.Chronometer;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import java.util.ArrayDeque;
import java.util.Locale;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The app's window: the page, the opening picture, and the plain call screen that covers the page
 * while the phone is locked. There is only one (singleTask), so a call never loses its page.
 */
public class MainActivity extends Activity {
    private static final class Question {
        String[] permissions;
        /** Hears whether all of them are allowed. */
        Consumer<Boolean> asked;
    }

    private static final Pattern RGB = Pattern.compile("rgba?\\((\\d{1,3}), ?(\\d{1,3}), ?(\\d{1,3}).*");

    private static MainActivity current;

    static MainActivity current() { return current; }

    Calls calls;
    Page page;
    private static final int VISIT = 77;
    private Files files;
    Signer signer;
    private FrameLayout root;
    private View opening;
    private View cover;
    private AlertDialog explained;
    private int color;
    private boolean visible;
    private boolean microphone;
    private boolean camera;
    /** What the user has allowed so far (`lost`). */
    private SharedPreferences allowed;
    /** Waits for the user to come back from another screen. */
    private Runnable back;
    private final ArrayDeque<Question> questions = new ArrayDeque<>();
    private final BroadcastReceiver unlocked = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) { lock(); }
    };

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        current = this;
        calls = Calls.of(this);
        allowed = getSharedPreferences("allowed", MODE_PRIVATE);
        files = new Files(this);
        signer = new Signer(this);
        page = new Page(this, files);
        setContentView(R.layout.main);
        root = findViewById(R.id.root);
        opening = findViewById(R.id.opening);
        color = getColor(R.color.background);
        root.addView(page.view, 0, new FrameLayout.LayoutParams(-1, -1));
        page.view.requestFocus();
        lock();
        registerReceiver(unlocked, new IntentFilter(Intent.ACTION_USER_PRESENT));

        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::goBack);

        // The page keeps clear of the phone's bars, the camera's hole and the keyboard.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, all) -> {
            Insets taken = all.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            view.setPadding(taken.left, taken.top, taken.right, taken.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        Uri link = link(getIntent());
        if (link != null && saved == null) page.open(link);
        else if (!page.restore(saved)) page.open(Page.HOME);
    }

    /** What another app, a notification or an answered call wants to see, or null. */
    private static Uri link(Intent intent) {
        Uri url = intent.getData();
        Uri.Builder open = Page.HOME.buildUpon().path("/open");
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            String title = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (text == null) return null;
            if (title != null) open.appendQueryParameter("title", title);
            return open.appendQueryParameter("text", text).build();
        }
        // nostr: links from other apps go to the page that opens them on the web.
        if (url != null && "nostr".equalsIgnoreCase(url.getScheme())) return open.appendQueryParameter("uri", url.toString()).build();
        return Page.ours(url) ? url : null;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        lock();
        Uri link = link(intent);
        if (link == null) return;
        // A call the page doesn't have yet: it looks for it while starting (Calls.answer).
        if (calls.starts(link)) page.open(link); else page.go(link);
    }

    @Override
    protected void onSaveInstanceState(Bundle saved) {
        super.onSaveInstanceState(saved);
        page.keep(saved);
    }

    @Override
    protected void onResume() {
        super.onResume();
        visible = true;
        lock();
        CallService.stop(this);
        calls.notices.clear();
        calls.notices.tellTest();
        calls.sendAddress();
    }

    @Override
    protected void onPause() {
        visible = false;
        // Now, not later: Android lets the microphone go on only when this starts while the app is in sight.
        if (!isFinishing() && talking()) CallService.start(this, camera);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        unregisterReceiver(unlocked);
        if (explained != null) explained.dismiss();
        if (current == this) current = null;
        calls.pageGone();
        CallService.stop(this);
        root.removeView(page.view);
        page.close();
        signer.close();
        super.onDestroy();
    }

    /** Before Android 13. Later ones call `back` themselves (onCreate). */
    @SuppressLint("GestureBackNavigation")
    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() { goBack(); }

    /** The page has its own history of places. */
    private void goBack() {
        if (!covered() && page.view.canGoBack()) page.view.goBack();
        else moveTaskToBack(true);
    }

    boolean visible() { return visible; }

    /* ----------------------------------- looks ----------------------------------- */

    /** The page's own background, behind the phone's bars. */
    void look(String css) {
        Matcher rgb = RGB.matcher(css);
        try {
            color = rgb.matches() ? Color.rgb(Integer.parseInt(rgb.group(1)), Integer.parseInt(rgb.group(2)), Integer.parseInt(rgb.group(3))) : Color.parseColor(css);
        } catch (IllegalArgumentException unknown) {
            return;
        }
        if (!covered()) paint(color);
    }

    private void paint(int shown) {
        root.setBackgroundColor(shown);
        boolean light = Color.red(shown) * 299 + Color.green(shown) * 587 + Color.blue(shown) * 114 > 128_000;
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), root);
        bars.setAppearanceLightStatusBars(light);
        bars.setAppearanceLightNavigationBars(light);
    }

    void ready() {
        opening.animate().alpha(0).setDuration(200).withEndAction(() -> opening.setVisibility(View.GONE));
    }

    void offline() {
        opening.animate().cancel();
        opening.setAlpha(1);
        opening.setVisibility(View.VISIBLE);
        TextView words = findViewById(R.id.offline);
        words.setText(calls.words(R.string.offline));
        words.setVisibility(View.VISIBLE);
    }

    void fullScreen(Dialog dialog) {
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(dialog.getWindow(), dialog.getWindow().getDecorView());
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        bars.hide(WindowInsetsCompat.Type.systemBars());
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    void awake(boolean on) {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    /* ----------------------------------- calls ----------------------------------- */

    boolean talking() {
        Calls.Call call = calls.current();
        return microphone || call != null && (call.answered || call.out);
    }

    /** What the page listens to and sees now: a call, a meeting, a voice message. */
    void media(boolean microphone, boolean camera) {
        this.microphone = microphone;
        this.camera = camera;
        callChanged();
    }

    void callChanged() {
        lock();
        if (!visible && !talking()) CallService.stop(this);
    }

    boolean covered() { return cover != null; }

    /**
     * A voice call answered on a locked phone shows over the lock screen, with a cover over the page.
     * The order matters: the window may show there only once the page is covered, and the cover goes
     * only once the phone is unlocked.
     */
    void lock() {
        if (Build.VERSION.SDK_INT < 28) return;
        boolean locked = getSystemService(KeyguardManager.class).isKeyguardLocked();
        Calls.Call call = calls.current();
        boolean show = locked && call != null && call.answered && call.overLock;
        if (show) cover(call);
        if (locked && covered() && !show) {
            // Over: back to the lock screen. The cover stays until the phone is unlocked. The window steps
            // back first: giving up its place over the lock screen while in front takes the phone seconds.
            ((Chronometer) cover.findViewById(R.id.kind)).stop();
            moveTaskToBack(true);
            root.postDelayed(this::leaveLockScreen, 1000);
            return;
        }
        setShowWhenLocked(show);
        setTurnScreenOn(show);
        if (!locked) uncover();
    }

    private void leaveLockScreen() {
        Calls.Call call = calls.current();
        if (Build.VERSION.SDK_INT < 28 || call != null && call.answered && call.overLock) return;
        setShowWhenLocked(false);
        setTurnScreenOn(false);
    }

    private void cover(Calls.Call call) {
        if (cover == null) {
            cover = getLayoutInflater().inflate(R.layout.call, root, false);
            cover.setBackgroundResource(R.color.background);
            cover.setClickable(true);
            page.view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
            getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING);
            root.addView(cover);
            paint(getColor(R.color.background));
        }
        String name = calls.name(call);
        ((TextView) cover.findViewById(R.id.initial)).setText(name.substring(0, name.offsetByCodePoints(0, 1)).toUpperCase(Locale.ROOT));
        ((TextView) cover.findViewById(R.id.name)).setText(name);
        Chronometer kind = cover.findViewById(R.id.kind);
        if (call.activeAt > 0) {
            kind.setBase(SystemClock.elapsedRealtime() - (System.currentTimeMillis() - call.activeAt));
            kind.start();
        } else {
            kind.stop();
            kind.setText(calls.words(R.string.connecting));
        }
        ((TextView) cover.findViewById(R.id.decline_label)).setText(calls.words(R.string.hang_up));
        ImageButton hangUp = cover.findViewById(R.id.decline);
        hangUp.setContentDescription(calls.words(R.string.hang_up));
        hangUp.setOnClickListener(view -> calls.hangUp(call));
        ((TextView) cover.findViewById(R.id.answer_label)).setText(calls.words(R.string.unlock));
        ImageButton unlock = cover.findViewById(R.id.answer);
        unlock.setImageResource(R.drawable.unlock);
        unlock.setBackgroundTintList(getColorStateList(R.color.surface));
        unlock.setContentDescription(calls.words(R.string.unlock));
        unlock.setOnClickListener(view -> {
            if (Build.VERSION.SDK_INT >= 26) getSystemService(KeyguardManager.class).requestDismissKeyguard(this, null);
        });
    }

    private void uncover() {
        if (cover == null) return;
        root.removeView(cover);
        cover = null;
        page.view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        page.view.requestFocus();
        paint(color);
    }

    /** The page keeps the focus under the cover, which it needs to take the call. Keys must not reach it. */
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (covered() && event.getKeyCode() != KeyEvent.KEYCODE_BACK && !event.isSystem()) return true;
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) lock();
    }

    /* --------------------------------- permissions ------------------------------- */

    boolean has(String permission) { return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED; }

    private boolean all(Question question) {
        for (String permission : question.permissions) if (!has(permission)) return false;
        return true;
    }

    /** Something allowed before that Android has taken back. */
    private boolean lost(String[] permissions) {
        for (String permission : permissions) if (!has(permission) && allowed.getBoolean(permission, false)) return true;
        return false;
    }

    /** Android takes one question at a time. */
    void ask(Consumer<Boolean> asked, String... permissions) {
        Question question = new Question();
        question.permissions = permissions;
        question.asked = asked;
        questions.add(question);
        if (questions.size() == 1) next();
    }

    private void next() {
        for (Question question; (question = questions.peek()) != null; ) {
            if (!all(question) && !covered()) {
                String[] permissions = question.permissions;
                if (!lost(permissions)) {
                    requestPermissions(permissions, 1);
                    return;
                }
                // Allowed "only this time" before, so Android asks again and again.
                new AlertDialog.Builder(this).setMessage(calls.words(R.string.while_using)).setPositiveButton(calls.words(R.string.ok), null)
                    .setOnDismissListener(dialog -> requestPermissions(permissions, 1)).show();
                return;
            }
            question.asked.accept(all(question));
            questions.remove();
        }
    }

    @Override
    public void onRequestPermissionsResult(int number, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(number, permissions, results);
        SharedPreferences.Editor now = allowed.edit();
        for (String permission : permissions) now.putBoolean(permission, has(permission));
        now.apply();
        Question question = questions.peek();
        if (question == null) return;
        question.asked.accept(all(question));
        questions.remove();
        next();
    }

    /** Refused for good: Android won't ask again, so this leads to the switch. */
    void explain(int words, String permission) {
        // The page may ask twice in a row.
        if (explained != null && explained.isShowing()) return;
        if (covered() || isFinishing() || shouldShowRequestPermissionRationale(permission)) return;
        explained = new AlertDialog.Builder(this)
            .setMessage(calls.words(words))
            .setNegativeButton(calls.words(R.string.cancel), null)
            .setPositiveButton(calls.words(R.string.settings), (dialog, button) ->
                outside(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getPackageName(), null))))
            .show();
    }

    /* --------------------------------- other apps -------------------------------- */

    /** One of the phone's own screens, and what to do after it. */
    void visit(Intent intent, Runnable then) {
        back = then;
        try {
            startActivityForResult(intent, VISIT);
        } catch (ActivityNotFoundException | SecurityException nothing) {
            back = null;
            then.run();
        }
    }

    void outside(Intent intent) {
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException | SecurityException nothing) {
            // No app for it.
        }
    }

    @Override
    protected void onActivityResult(int number, int result, Intent data) {
        super.onActivityResult(number, result, data);
        if (number == VISIT) {
            Runnable then = back;
            back = null;
            if (then != null) then.run();
            return;
        }
        if (number == Signer.NUMBER) {
            signer.result(result == RESULT_OK, data);
            return;
        }
        files.result(number, result == RESULT_OK, data);
    }
}
