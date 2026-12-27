package buzz.nostr.app;

import android.net.Uri;

import com.google.androidbrowserhelper.trusted.LauncherActivity;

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
}
