package buzz.nostr.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;

/** Android's answers while the app updates itself, and the new version's first word. */
public class UpdateReceiver extends BroadcastReceiver {
    @Override
    @SuppressWarnings("deprecation") // The typed getter is new in Android 13.
    public void onReceive(Context context, Intent intent) {
        Update update = Calls.of(context).update;
        if (Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) {
            update.replaced();
            return;
        }
        Intent question = Build.VERSION.SDK_INT >= 33 ? intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class) : intent.getParcelableExtra(Intent.EXTRA_INTENT);
        update.news(intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE), question);
    }
}
