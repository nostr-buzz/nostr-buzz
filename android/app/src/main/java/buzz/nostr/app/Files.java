package buzz.nostr.app;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/**
 * Files in and out of the page, which a browser would take care of: choosing and taking pictures,
 * saving to Downloads, and the phone's share sheet. The page hands files over in pieces.
 */
final class Files {
    private static final String PROVIDER = "buzz.nostr.app.files";
    private static final int CHOOSE = 1;
    private static final int CAPTURE = 2;

    private static final class Sent {
        File file;
        String type;
    }

    private interface Work { void run() throws Exception; }

    private final MainActivity activity;
    private final File folder;
    private final Handler main = new Handler(Looper.getMainLooper());
    /** One thread, so the pieces of a file stay in order. */
    private final ExecutorService disk = Executors.newSingleThreadExecutor();
    private final Map<Long, Sent> sent = new HashMap<>();
    private ValueCallback<Uri[]> waiting;
    private Uri taken;

    Files(MainActivity activity) {
        this.activity = activity;
        folder = new File(activity.getCacheDir(), "files");
        // Whatever was shared or taken last time has long been read.
        disk.execute(() -> clear(folder));
    }

    void close() {
        answer(null);
        disk.shutdown();
    }

    private static void clear(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File one : inside) clear(one);
        file.delete();
    }

    /** A new file of this name, in a folder of its own. */
    private File place(String name) throws IOException {
        String clean = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").replaceAll("^\\.+", "_");
        if (clean.length() > 120) clean = clean.substring(clean.length() - 120);
        File own = new File(folder, java.util.UUID.randomUUID().toString());
        if (!own.mkdirs()) throw new IOException("No room");
        return new File(own, clean.isEmpty() ? "file" : clean);
    }

    private Uri uri(File file) { return FileProvider.getUriForFile(activity, PROVIDER, file); }

    /* ------------------------------ out of the page ------------------------------ */

    /** `done` hears on the main thread whether it worked. */
    void fromPage(JSONObject message, Consumer<Boolean> done) {
        switch (message.optString("do")) {
            case "file":
                work(done, () -> {
                    Sent next = new Sent();
                    next.file = place(message.getString("name"));
                    String type = message.optString("type").split(";")[0];
                    next.type = type.matches("[\\w.+-]+/[\\w.+-]+") ? type : "application/octet-stream";
                    if (!next.file.createNewFile()) throw new IOException("Exists");
                    sent.put(message.getLong("file"), next);
                });
                break;
            case "part":
                work(done, () -> {
                    try (OutputStream out = new FileOutputStream(sent.get(message.getLong("file")).file, true)) {
                        out.write(Base64.decode(message.getString("data"), Base64.DEFAULT));
                    }
                });
                break;
            case "save":
                work(done, () -> save(sent.remove(message.getLong("file"))));
                break;
            case "share":
                share(message, done);
                break;
            default:
                done.accept(false);
        }
    }

    private void work(Consumer<Boolean> done, Work work) {
        disk.execute(() -> {
            boolean worked = true;
            try {
                work.run();
            } catch (Exception failed) {
                worked = false;
            }
            boolean result = worked;
            main.post(() -> done.accept(result));
        });
    }

    private void save(Sent file) throws IOException {
        if (Build.VERSION.SDK_INT < 29) {
            // Older phones let an app write there only with access to every file: the user picks a place instead.
            main.post(() -> send(new Intent(Intent.ACTION_SEND), Collections.singletonList(file)));
            return;
        }
        ContentResolver store = activity.getContentResolver();
        ContentValues about = new ContentValues();
        about.put(MediaStore.Downloads.DISPLAY_NAME, file.file.getName());
        about.put(MediaStore.Downloads.MIME_TYPE, file.type);
        about.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        about.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri place = store.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, about);
        if (place == null) throw new IOException("No Downloads");
        try (InputStream in = new FileInputStream(file.file); OutputStream out = store.openOutputStream(place)) {
            byte[] piece = new byte[65536];
            for (int size; (size = in.read(piece)) > 0; ) out.write(piece, 0, size);
        } catch (IOException failed) {
            store.delete(place, null, null);
            throw failed;
        }
        about.clear();
        about.put(MediaStore.Downloads.IS_PENDING, 0);
        store.update(place, about, null, null);
        clear(file.file.getParentFile());
        main.post(() -> Toast.makeText(activity, activity.calls.words(R.string.saved), Toast.LENGTH_SHORT).show());
    }

    private void share(JSONObject message, Consumer<Boolean> done) {
        List<Sent> files = new ArrayList<>();
        work(ready -> {
            if (!ready) {
                done.accept(false);
                return;
            }
            Intent intent = new Intent(files.size() > 1 ? Intent.ACTION_SEND_MULTIPLE : Intent.ACTION_SEND);
            String text = (message.optString("text") + "\n" + message.optString("url")).trim();
            if (!text.isEmpty()) intent.putExtra(Intent.EXTRA_TEXT, text);
            String title = message.optString("title");
            if (!title.isEmpty()) intent.putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TITLE, title);
            done.accept(send(intent, files));
        }, () -> {
            JSONArray numbers = message.optJSONArray("files");
            for (int i = 0; numbers != null && i < numbers.length(); i++) {
                Sent file = sent.remove(numbers.getLong(i));
                if (file == null) throw new IOException("Unknown file");
                files.add(file);
            }
        });
    }

    private boolean send(Intent intent, List<Sent> files) {
        String type = files.isEmpty() ? "text/plain" : files.get(0).type;
        ArrayList<Uri> uris = new ArrayList<>();
        for (Sent file : files) {
            uris.add(uri(file.file));
            if (!file.type.equals(type)) type = "*/*";
        }
        intent.setType(type);
        if (uris.size() == 1) intent.putExtra(Intent.EXTRA_STREAM, uris.get(0));
        else if (!uris.isEmpty()) intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
        if (!uris.isEmpty()) {
            ClipData clip = ClipData.newRawUri(null, uris.get(0));
            for (int i = 1; i < uris.size(); i++) clip.addItem(new ClipData.Item(uris.get(i)));
            intent.setClipData(clip);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        }
        try {
            activity.startActivity(Intent.createChooser(intent, null));
            return true;
        } catch (ActivityNotFoundException nothing) {
            return false;
        }
    }

    /* ------------------------------- into the page ------------------------------- */

    /** The page's file button. */
    void choose(ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams wanted) {
        answer(null);
        waiting = callback;
        Set<String> types = new LinkedHashSet<>();
        for (String list : wanted.getAcceptTypes()) {
            for (String one : list.split(",")) {
                String type = one.trim().toLowerCase(Locale.ROOT);
                if (type.startsWith(".")) type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(type.substring(1));
                // A kind of file the phone has no name for: every file, rather than none.
                if (type == null) type = "*/*";
                if (!type.isEmpty()) types.add(type);
            }
        }
        boolean image = types.stream().anyMatch(type -> type.startsWith("image/"));
        boolean video = types.stream().anyMatch(type -> type.startsWith("video/"));
        if (wanted.isCaptureEnabled() && (image || video)) {
            activity.ask(allowed -> {
                if (waiting != callback) return;
                if (!allowed || !open(camera(!image), CAPTURE)) pick(types, wanted, false);
            }, Manifest.permission.CAMERA);
            return;
        }
        // Without the permission, a phone refuses to open its camera for an app that could ask for it.
        pick(types, wanted, image && activity.has(Manifest.permission.CAMERA));
    }

    private void pick(Set<String> types, WebChromeClient.FileChooserParams wanted, boolean withCamera) {
        Intent files = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType(types.size() == 1 ? types.iterator().next() : "*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, wanted.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE);
        if (types.size() > 1 && !types.contains("*/*")) files.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
        Intent chooser = Intent.createChooser(files, null);
        Intent camera = withCamera ? camera(false) : null;
        if (camera != null) chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] {camera});
        if (!open(chooser, CHOOSE)) answer(null);
    }

    private Intent camera(boolean video) {
        try {
            taken = uri(place(System.currentTimeMillis() + (video ? ".mp4" : ".jpg")));
        } catch (IOException full) {
            return null;
        }
        Intent intent = new Intent(video ? MediaStore.ACTION_VIDEO_CAPTURE : MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, taken);
        intent.setClipData(ClipData.newRawUri(null, taken));
        return intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    private boolean open(Intent intent, int number) {
        if (intent == null) return false;
        try {
            activity.startActivityForResult(intent, number);
            return true;
        } catch (ActivityNotFoundException | SecurityException refused) {
            return false;
        }
    }

    void result(int number, boolean chosen, Intent data) {
        if (number != CHOOSE && number != CAPTURE) return;
        List<Uri> uris = new ArrayList<>();
        ClipData clip = data == null ? null : data.getClipData();
        if (chosen && clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) add(uris, clip.getItemAt(i).getUri());
        } else if (chosen && data != null && data.getData() != null) {
            add(uris, data.getData());
        } else if (chosen && taken != null) {
            // The camera wrote where it was told to, and names nothing.
            uris.add(taken);
        }
        taken = null;
        answer(uris.isEmpty() ? null : uris.toArray(new Uri[0]));
    }

    /** The app that answers could name a file only this app can read. Those are never handed to the page. */
    private void add(List<Uri> uris, Uri uri) {
        if (uri == null || !"content".equals(uri.getScheme())) return;
        if (uri.equals(taken) || !String.valueOf(uri.getAuthority()).endsWith(PROVIDER)) uris.add(uri);
    }

    private void answer(Uri[] uris) {
        ValueCallback<Uri[]> callback = waiting;
        waiting = null;
        if (callback != null) callback.onReceiveValue(uris);
    }
}
