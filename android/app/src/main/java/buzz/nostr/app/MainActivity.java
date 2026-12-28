package buzz.nostr.app;

import android.net.Uri;

import androidx.browser.customtabs.CustomTabsCallback;

import com.google.androidbrowserhelper.trusted.LauncherActivity;
import com.google.androidbrowserhelper.trusted.SessionStore;
import com.google.androidbrowserhelper.trusted.TwaLauncher;

/** Opens the released site full screen. */
public class MainActivity extends LauncherActivity {
    @Override
    protected Uri getLaunchingUrl() {
        Uri link = getIntent().getData();
        // nostr: links from other apps go to the page that opens them on the web.
        if (link != null && "nostr".equalsIgnoreCase(link.getScheme())) {
            return Uri.parse("https://nostr.buzz/open").buildUpon().appendQueryParameter("uri", link.toString()).build();
        }
        return super.getLaunchingUrl();
    }

    // Calls: the app and the page talk while it is open (Page).
    @Override
    protected TwaLauncher createTwaLauncher() {
        TwaLauncher launcher = super.createTwaLauncher();
        if (Calls.supported(this)) Calls.of(this).page.connect(launcher.getProviderPackage(), SessionStore.makeSessionId(getTaskId()));
        return launcher;
    }

    @Override
    protected CustomTabsCallback getCustomTabsCallback() {
        return Calls.supported(this) ? Calls.of(this).page : super.getCustomTabsCallback();
    }
}
