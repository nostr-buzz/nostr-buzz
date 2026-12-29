package buzz.nostr.app;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** Looks twice a day whether there is a new version, also with the app closed. */
public class UpdateCheck extends JobService {
    @Override
    public boolean onStartJob(JobParameters job) {
        Update update = Calls.of(this).update;
        new Thread(() -> {
            update.check();
            jobFinished(job, false);
        }, "update-check").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters job) { return true; }
}
