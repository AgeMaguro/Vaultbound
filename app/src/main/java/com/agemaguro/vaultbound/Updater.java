package com.agemaguro.vaultbound;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Looks for a newer build on the public GitHub release, downloads it and opens Android's installer
 *  (Android always asks before installing, and refuses an APK signed with a different key).
 *  The release holds Vaultbound.apk and version.txt (the build number = versionCode). */
class Updater {
    interface Out {
        void reply(String id, String type, Object value);
    }

    private static final String BASE = "https://github.com/AgeMaguro/Vaultbound/releases/download/vaultbound-latest/";
    private static final String FILE = "Vaultbound-update.apk";
    private static final String APK = "application/vnd.android.package-archive";

    private final Activity act;
    private final Out out;
    private BroadcastReceiver receiver;
    private long downloadId = -1;
    private String callId;                    // the page's request that is waiting for the download

    Updater(Activity act, Out out) {
        this.act = act;
        this.out = out;
    }

    /** Replies {newer, latest}. */
    void check(String id) {
        new Thread(() -> {
            try {
                int latest = fetchLatest();
                long mine = act.getPackageManager().getPackageInfo(act.getPackageName(), 0).getLongVersionCode();
                out.reply(id, "ok", new JSONObject().put("newer", latest > mine).put("latest", "1.0." + latest));
            } catch (Exception e) {
                out.reply(id, "error", "Couldn't check for updates. Try again later.");
            }
        }, "update-check").start();
    }

    private static int fetchLatest() throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(BASE + "version.txt").openConnection();
        c.setConnectTimeout(8000);
        c.setReadTimeout(8000);
        c.setUseCaches(false);
        try {
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
                String line = r.readLine();
                if (line == null) throw new IOException("empty version file");
                return Integer.parseInt(line.trim());
            }
        } finally {
            c.disconnect();
        }
    }

    /** Download the new APK and open the installer. Call on the main thread. */
    void install(String id) {
        if (callId != null) {
            out.reply(id, "error", "The update is already downloading.");
            return;
        }
        try {
            if (!act.getPackageManager().canRequestPackageInstalls()) {
                act.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + act.getPackageName())));
                out.reply(id, "error", "Allow Vaultbound to install updates, come back, and tap Update again.");
                return;
            }
            File old = new File(act.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), FILE);
            if (old.exists() && !old.delete()) throw new IOException("the old download is in the way");
            listen();
            DownloadManager.Request r = new DownloadManager.Request(Uri.parse(BASE + "Vaultbound.apk"));
            r.setTitle("Vaultbound update");
            r.setMimeType(APK);
            r.setDestinationInExternalFilesDir(act, Environment.DIRECTORY_DOWNLOADS, FILE);
            r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            downloadId = act.getSystemService(DownloadManager.class).enqueue(r);
            callId = id;
        } catch (Exception e) {
            out.reply(id, "error", "The update didn't start: " + e.getMessage());
        }
    }

    private void listen() {
        if (receiver != null) return;
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent i) {
                if (callId != null && i.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1) == downloadId) finished();
            }
        };
        IntentFilter f = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= 33) act.registerReceiver(receiver, f, Context.RECEIVER_EXPORTED);
        else act.registerReceiver(receiver, f);
    }

    private void finished() {
        String id = callId;
        callId = null;
        Uri file = act.getSystemService(DownloadManager.class).getUriForDownloadedFile(downloadId);
        if (file == null) {
            out.reply(id, "error", "The update didn't download. Check your connection and try again.");
            return;
        }
        try {
            act.startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(file, APK)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
            out.reply(id, "ok", true);
        } catch (Exception e) {
            out.reply(id, "error", "Android's installer didn't open. Tap the finished download in your notifications instead.");
        }
    }

    void release() {
        if (receiver != null) act.unregisterReceiver(receiver);
        receiver = null;
    }
}
