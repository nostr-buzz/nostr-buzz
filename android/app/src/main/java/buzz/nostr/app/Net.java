package buzz.nostr.app;

import org.json.JSONObject;

import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** Tells the push server something while no page is open to do it. */
final class Net {
    private static final ExecutorService LINE = Executors.newCachedThreadPool();
    private static final int TRIES = 3;

    private static volatile Future<?> last;

    /** Waits a little for what was just posted: Android may stop the app right after a message. */
    static void settle() throws InterruptedException {
        Future<?> posted = last;
        if (posted == null) return;
        try {
            posted.get(5, TimeUnit.SECONDS);
        } catch (ExecutionException | TimeoutException given) {
            // It was only a receipt.
        }
    }

    static void post(String url, JSONObject body) {
        byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
        last = LINE.submit(() -> {
            for (int attempt = 1; attempt <= TRIES; attempt++) {
                if (sent(url, bytes)) return;
                try {
                    Thread.sleep(1000L * attempt);
                } catch (InterruptedException stopped) {
                    return;
                }
            }
        });
    }

    private static boolean sent(String url, byte[] bytes) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(4000);
            connection.setReadTimeout(4000);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setDoOutput(true);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(bytes);
            }
            // A refusal stays a refusal.
            return connection.getResponseCode() < 500;
        } catch (IOException offline) {
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private Net() { }
}
