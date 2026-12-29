package buzz.nostr.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Dialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.GeolocationPermissions;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebSettingsCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

/**
 * nostr.buzz in a window of the app's own, and the channel the two talk over (src/lib/androidApp.ts).
 * Only our own pages run in it, and only they get the channel, the camera and the microphone.
 */
final class Page {
    static final Uri HOME = Uri.parse("https://nostr.buzz/");
    /** What a link may open in another app. Never `intent:`, which could open any part of any app. */
    private static final List<String> OUTSIDE = Arrays.asList("https", "http", "mailto", "tel", "sms", "geo", "lightning", "bitcoin", "nostrconnect", "nostrsigner");
    private static final long RETRY_MS = 3000;

    static boolean ours(Uri url) {
        return url != null && "https".equals(url.getScheme()) && "nostr.buzz".equals(url.getAuthority());
    }

    private final MainActivity activity;
    private final Files files;
    final WebView view;
    private JavaScriptReplyProxy channel;
    private boolean failed;

    @SuppressLint("SetJavaScriptEnabled") // Only nostr.buzz opens here.
    Page(MainActivity activity, Files files) {
        this.activity = activity;
        this.files = files;
        view = new WebView(activity);
        view.setBackgroundColor(Color.TRANSPARENT);
        WebView.setWebContentsDebuggingEnabled((activity.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0);

        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        // Tells the site it is already installed (isStandalone in src/lib/push/client.ts), and which version (androidUpdate.ts).
        settings.setUserAgentString(settings.getUserAgentString() + " NostrBuzzApp/" + activity.getString(R.string.version));
        // The face or fingerprint of the app lock. The site names this app in /.well-known/assetlinks.json.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
            WebSettingsCompat.setWebAuthenticationSupport(settings, WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_APP);
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(view, "buzzAndroid", Collections.singleton("https://nostr.buzz"), (from, message, origin, mainFrame, reply) -> {
                if (!mainFrame || !ours(origin) || message.getData() == null) return;
                channel = reply;
                try {
                    fromPage(new JSONObject(message.getData()));
                } catch (JSONException broken) {
                    // Not ours.
                }
            });
        }
        view.setWebViewClient(new Pages());
        view.setWebChromeClient(new Questions());
        view.setDownloadListener((url, agent, disposition, type, size) -> outside(Uri.parse(url)));
    }

    void open(Uri url) {
        channel = null;
        view.loadUrl((ours(url) ? url : HOME).toString());
    }

    /** Shows one of our pages without starting over, when the page is there to do it. */
    void go(Uri url) {
        String path = url.getEncodedPath();
        if (path == null || path.isEmpty()) path = "/";
        if (url.getEncodedQuery() != null) path += "?" + url.getEncodedQuery();
        if (url.getEncodedFragment() != null) path += "#" + url.getEncodedFragment();
        if (!send(Calls.json("type", "open", "path", path))) open(url);
    }

    boolean send(JSONObject message) {
        if (channel == null) return false;
        channel.postMessage(message.toString());
        return true;
    }

    /** Where the page was, for when Android closes the app behind others and it is opened again. */
    void keep(Bundle saved) { view.saveState(saved); }

    boolean restore(Bundle saved) { return saved != null && view.restoreState(saved) != null; }

    void close() {
        channel = null;
        files.close();
        view.destroy();
    }

    /* ------------------------------ asked by the page ---------------------------- */

    private void answer(JSONObject question, JSONObject answer) {
        try {
            send(answer.put("type", "reply").put("to", question.optLong("ask")));
        } catch (JSONException never) {
            throw new IllegalStateException(never);
        }
    }

    private void fromPage(JSONObject message) {
        Calls calls = activity.calls;
        switch (message.optString("do")) {
            case "look":
                calls.language(message.optString("language"));
                activity.look(message.optString("color"));
                calls.notices.tellTest();
                break;
            case "state":
                calls.notices.state(activity, (permission, endpoint) -> answer(message, Notices.state(permission, endpoint)));
                break;
            case "ask":
                calls.notices.ask(activity, (permission, endpoint) -> answer(message, Notices.state(permission, endpoint)));
                break;
            case "ready":
                answer(message, new Ready(activity).state());
                break;
            case "prepare":
                new Ready(activity).prepare(state -> answer(message, state));
                break;
            case "phone-settings":
                new Ready(activity).settings(state -> answer(message, state));
                break;
            case "update":
                calls.update.start();
                break;
            case "update-state":
                answer(message, calls.update.state());
                break;
            case "signer-there":
                answer(message, Calls.json("there", activity.signer.there()));
                break;
            case "signer":
                activity.signer.ask(message, given -> answer(message, given));
                break;
            case "awake":
                activity.awake(message.optBoolean("on"));
                break;
            case "media":
                activity.media(message.optBoolean("microphone"), message.optBoolean("camera"));
                break;
            case "paste":
                answer(message, Calls.json("text", paste()));
                break;
            case "file":
            case "part":
            case "save":
            case "share":
                files.fromPage(message, worked -> answer(message, Calls.json("worked", worked)));
                break;
            case "badge":
                // Android marks the icon by itself.
                break;
            default:
                calls.fromPage(message);
        }
    }

    /** Only asked for by a tap, and Android tells the user about it. */
    private String paste() {
        ClipData clip = activity.covered() ? null : activity.getSystemService(ClipboardManager.class).getPrimaryClip();
        return clip == null || clip.getItemCount() == 0 ? "" : String.valueOf(clip.getItemAt(0).coerceToText(activity));
    }

    private void outside(Uri url) {
        String scheme = url.getScheme();
        if (scheme == null || !OUTSIDE.contains(scheme.toLowerCase(Locale.ROOT)) || activity.covered()) return;
        activity.outside(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
    }

    /* ----------------------------------- pages ----------------------------------- */

    private final class Pages extends WebViewClient {
        private final Runnable retry = () -> {
            if (failed) view.reload();
        };

        @Override
        public boolean shouldOverrideUrlLoading(WebView from, WebResourceRequest request) {
            Uri url = request.getUrl();
            // What a page embeds stays in its frame, and may not open other apps.
            if (!request.isForMainFrame()) return !Arrays.asList("https", "about", "blob").contains(url.getScheme());
            if (ours(url)) return false;
            outside(url);
            return true;
        }

        @Override
        public void onPageStarted(WebView from, String url, Bitmap icon) {
            channel = null;
            failed = false;
            activity.media(false, false);
            activity.awake(false);
        }

        @Override
        public void onPageCommitVisible(WebView from, String url) {
            if (!failed) activity.ready();
        }

        /** Opened with no connection: tried again until it is back. */
        @Override
        public void onReceivedError(WebView from, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame()) return;
            failed = true;
            activity.offline();
            view.removeCallbacks(retry);
            view.postDelayed(retry, RETRY_MS);
        }

        /** Android ends the page's process when memory runs out. Without this the app would close too. */
        @Override
        public boolean onRenderProcessGone(WebView from, RenderProcessGoneDetail detail) {
            channel = null;
            activity.recreate();
            return true;
        }
    }

    /* --------------------- camera, microphone and other questions ---------------- */

    private final class Questions extends WebChromeClient {
        private Dialog full;

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            List<String> wanted = Arrays.asList(request.getResources());
            boolean microphone = wanted.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE);
            boolean camera = wanted.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
            Uri origin = Uri.parse(request.getOrigin().toString().replaceAll("/$", ""));
            if (!ours(origin) || !microphone && !camera) {
                request.deny();
                return;
            }
            List<String> permissions = new ArrayList<>();
            List<String> granted = new ArrayList<>();
            if (microphone) {
                permissions.add(Manifest.permission.RECORD_AUDIO);
                granted.add(PermissionRequest.RESOURCE_AUDIO_CAPTURE);
            }
            if (camera) {
                permissions.add(Manifest.permission.CAMERA);
                granted.add(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
            }
            activity.ask(allowed -> {
                if (allowed) {
                    request.grant(granted.toArray(new String[0]));
                    return;
                }
                request.deny();
                boolean silent = microphone && !activity.has(Manifest.permission.RECORD_AUDIO);
                activity.explain(silent ? R.string.allow_microphone : R.string.allow_camera, silent ? Manifest.permission.RECORD_AUDIO : Manifest.permission.CAMERA);
            }, permissions.toArray(new String[0]));
        }

        @Override
        public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
            if (!ours(Uri.parse(origin))) {
                callback.invoke(origin, false, false);
                return;
            }
            // Either is enough: the user may give only the rough place.
            activity.ask(all -> callback.invoke(origin,
                activity.has(Manifest.permission.ACCESS_FINE_LOCATION) || activity.has(Manifest.permission.ACCESS_COARSE_LOCATION), false),
                Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION);
        }

        @Override
        public boolean onShowFileChooser(WebView from, ValueCallback<Uri[]> callback, FileChooserParams wanted) {
            if (activity.covered()) return false;
            files.choose(callback, wanted);
            return true;
        }

        // Nothing of the page may show over the lock screen.
        @Override
        public boolean onJsAlert(WebView from, String url, String message, JsResult result) { return hidden(result); }

        @Override
        public boolean onJsConfirm(WebView from, String url, String message, JsResult result) { return hidden(result); }

        private boolean hidden(JsResult result) {
            if (activity.covered()) result.cancel();
            return activity.covered();
        }

        /** The app opens a new page only for a call the user just answered. */
        @Override
        public boolean onJsBeforeUnload(WebView from, String url, String message, JsResult result) {
            result.confirm();
            return true;
        }

        @Override
        public void onShowCustomView(View video, CustomViewCallback callback) {
            onHideCustomView();
            if (activity.covered()) {
                callback.onCustomViewHidden();
                return;
            }
            full = new Dialog(activity, android.R.style.Theme_Black_NoTitleBar_Fullscreen);
            full.setContentView(video);
            full.setOnDismissListener(closed -> {
                full = null;
                callback.onCustomViewHidden();
            });
            activity.fullScreen(full);
            full.show();
        }

        @Override
        public void onHideCustomView() {
            if (full != null) full.dismiss();
        }
    }
}
