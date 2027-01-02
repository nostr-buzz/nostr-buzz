package buzz.nostr.app;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Locale;
import java.util.TimeZone;

/**
 * The app's own updates: tells about a new version, downloads it and hands it to Android, which
 * installs it over this one. Android itself refuses a file that isn't signed with this app's key,
 * isn't this app, or is older.
 */
final class Update {
    /** Fixed here: the page can only say "now". */
    private static final String APP = "https://github.com/nostr-buzz/nostr-buzz/releases/latest/download/nostr.buzz-android.apk";
    private static final String NEWEST = "https://nostr.buzz/version.json";
    static final Uri SETTINGS = Uri.parse("https://nostr.buzz/settings?s=about");
    private static final int CHECK = 1;
    private static final long CHECK_EVERY_MS = 12 * 60 * 60 * 1000;
    /** The site is live before the app of the same release can be downloaded. */
    private static final long READY_MS = 30 * 60 * 1000;
    private static final int PATIENCE_MS = 20_000;
    private static final int LOOK_MS = 3000;
    /** Once the user answered, Android checks the file before it closes the app: up to this long. */
    private static final int INSTALL_MS = 90_000;

    private final Context context;
    private final Calls calls;
    private final SharedPreferences store;
    /** "none", "downloading", "installing" or "failed". */
    private String stage = "none";
    private int percent;
    /** The installation Android was asked for. */
    private int asked = -1;

    Update(Context context, Calls calls) {
        this.context = context;
        this.calls = calls;
        store = context.getSharedPreferences("update", Context.MODE_PRIVATE);
        JobScheduler jobs = context.getSystemService(JobScheduler.class);
        if (jobs.getPendingJob(CHECK) == null) {
            jobs.schedule(new JobInfo.Builder(CHECK, new ComponentName(context, UpdateCheck.class))
                .setPeriodic(CHECK_EVERY_MS).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).build());
        }
    }

    JSONObject state() { return Calls.json("type", "update", "stage", stage, "percent", percent); }

    private void set(String next, int done) {
        if (stage.equals(next) && percent == done) return;
        stage = next;
        percent = done;
        calls.send(state());
    }

    /* ---------------------------------- a new one -------------------------------- */

    /** Called off the main thread, now and then, also with the app closed. */
    void check() {
        try {
            JSONObject site = new JSONObject(read(NEWEST));
            String newest = site.optString("android");
            SimpleDateFormat time = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.ROOT);
            time.setTimeZone(TimeZone.getTimeZone("UTC"));
            if (System.currentTimeMillis() - time.parse(site.optString("builtAt")).getTime() < READY_MS) return;
            if (!newer(newest) || newest.equals(store.getString("told", ""))) return;
            calls.onMain(ready -> {
                MainActivity open = MainActivity.current();
                // The page says it itself.
                if (open != null && open.visible()) return;
                store.edit().putString("told", newest).apply();
                calls.notices.tell("update", calls.words(R.string.new_version) + " " + newest, calls.words(R.string.tap_to_update), SETTINGS);
            });
        } catch (IOException | JSONException | ParseException later) {
            // Asked again next time.
        }
    }

    private boolean newer(String version) {
        if (!version.matches("\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}")) return false;
        String[] theirs = version.split("\\.");
        String[] ours = context.getString(R.string.version).split("\\.");
        for (int part = 0; part < 3; part++) {
            int difference = Integer.parseInt(theirs[part]) - Integer.parseInt(ours[part]);
            if (difference != 0) return difference > 0;
        }
        return false;
    }

    private static String read(String url) throws IOException {
        HttpURLConnection connection = open(url);
        try (InputStream in = connection.getInputStream()) {
            ByteArrayOutputStream text = new ByteArrayOutputStream();
            byte[] piece = new byte[4096];
            for (int size; (size = in.read(piece)) > 0 && text.size() < 100_000; ) text.write(piece, 0, size);
            return new String(text.toByteArray(), StandardCharsets.UTF_8);
        } finally {
            connection.disconnect();
        }
    }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(PATIENCE_MS);
        connection.setReadTimeout(PATIENCE_MS);
        connection.setUseCaches(false);
        if (connection.getResponseCode() != 200) {
            connection.disconnect();
            throw new IOException("Not there");
        }
        return connection;
    }

    /* ----------------------------------- install --------------------------------- */

    void start() {
        if (stage.equals("downloading") || stage.equals("installing")) return;
        set("downloading", 0);
        new Thread(() -> {
            int session = -1;
            PackageInstaller installer = context.getPackageManager().getPackageInstaller();
            try {
                for (PackageInstaller.SessionInfo old : installer.getMySessions()) installer.abandonSession(old.getSessionId());
                session = installer.createSession(params());
                download(installer, session);
                int done = session;
                calls.onMain(ready -> install(installer, done));
            } catch (IOException | RuntimeException failed) {
                if (session != -1) {
                    try {
                        installer.abandonSession(session);
                    } catch (RuntimeException gone) {
                        // Android ended it already.
                    }
                }
                calls.onMain(ready -> set("failed", 0));
            }
        }, "update").start();
    }

    private PackageInstaller.SessionParams params() {
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        if (Build.VERSION.SDK_INT >= 26) params.setInstallReason(android.content.pm.PackageManager.INSTALL_REASON_USER);
        // From the second time on, Android 12 and later doesn't ask again.
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        return params;
    }

    private void download(PackageInstaller installer, int number) throws IOException {
        HttpURLConnection connection = open(APP);
        long total = connection.getContentLengthLong();
        try (PackageInstaller.Session session = installer.openSession(number);
             InputStream in = connection.getInputStream();
             OutputStream out = session.openWrite("nostr.buzz", 0, total)) {
            byte[] piece = new byte[64 * 1024];
            long had = 0;
            for (int size; (size = in.read(piece)) > 0; ) {
                out.write(piece, 0, size);
                had += size;
                int now = total > 0 ? (int) (had * 100 / total) : 0;
                calls.onMain(ready -> { if (stage.equals("downloading")) set("downloading", now); });
            }
            if (total > 0 && had != total) throw new IOException("Cut off");
            session.fsync(out);
        } finally {
            connection.disconnect();
        }
    }

    @SuppressLint("ApplySharedPref")
    private void install(PackageInstaller installer, int number) {
        // Installing closes the app: never in the middle of a call.
        if (calls.current() != null || MainActivity.current() != null && MainActivity.current().talking()) {
            calls.later(() -> install(installer, number), 5000);
            return;
        }
        set("installing", 100);
        asked = number;
        // Written at once: Android may close the app the next moment.
        store.edit().putLong("at", System.currentTimeMillis()).commit();
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
        try (PackageInstaller.Session session = installer.openSession(number)) {
            session.commit(PendingIntent.getBroadcast(context, 9, new Intent(context, UpdateReceiver.class), flags).getIntentSender());
        } catch (IOException | RuntimeException refused) {
            set("failed", 0);
        }
    }

    /** What Android says about the installation. */
    void news(int status, Intent question) {
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION && question != null) {
            MainActivity open = MainActivity.current();
            if (open == null || !open.visible()) {
                // Away meanwhile: the page offers it again.
                set("none", 0);
                return;
            }
            int number = asked;
            open.visit(question, () -> calls.later(() -> await(number, 0), LOOK_MS));
        } else if (status == PackageInstaller.STATUS_FAILURE_ABORTED) {
            set("none", 0);
        } else if (status != PackageInstaller.STATUS_SUCCESS) {
            set("failed", 0);
        }
    }

    /**
     * Some phones come back at once, with the question still open. So: as long as Android has the
     * installation, it goes on, and only a long time back in the app without one means it won't come.
     */
    private void await(int number, int waited) {
        if (number != asked || !stage.equals("installing")) return;
        MainActivity open = MainActivity.current();
        boolean back = open != null && open.visible();
        if (context.getPackageManager().getPackageInstaller().getSessionInfo(number) == null || waited >= INSTALL_MS) {
            set("none", 0);
            return;
        }
        calls.later(() -> await(number, back ? waited + LOOK_MS : waited), LOOK_MS);
    }

    /** Android closed the app to replace it, and lets no app open itself again. */
    void replaced() {
        boolean own = System.currentTimeMillis() - store.getLong("at", 0) < 10 * 60 * 1000;
        store.edit().remove("at").apply();
        if (own) calls.notices.tell("update", calls.words(R.string.updated), calls.words(R.string.tap_to_open), Page.HOME);
    }
}
