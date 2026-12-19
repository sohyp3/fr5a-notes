package com.fr5a.notes;

import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * The app's own updates (lib/platform/updates.ts): downloads the APK the signed list names, checks
 * its hash, and opens Android's installer, which asks the user and checks the app's signature.
 */
@CapacitorPlugin(name = "ApkInstaller")
public class ApkInstallerPlugin extends Plugin {

    private static final String DAMAGED =
        "The download is damaged, so it wasn’t installed. Try again.";
    private static final String BROKE_OFF =
        "The download broke off. Check your connection and try again.";
    private static final String UNAVAILABLE = "The update isn’t available now. Try again later.";

    private File folder() {
        return new File(getContext().getCacheDir(), "updates");
    }

    /**
     * {url, name, size, sha256}: answers {opened}, false when the user didn't let fr5a install apps.
     * Asked for first: Android may restart the app when it's allowed.
     */
    @PluginMethod
    public void install(PluginCall call) {
        if (getContext().getPackageManager().canRequestPackageInstalls()) {
            download(call);
            return;
        }
        Uri self = Uri.parse("package:" + getContext().getPackageName());
        startActivityForResult(
            call,
            new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, self),
            "asked"
        );
    }

    @ActivityCallback
    private void asked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (getContext().getPackageManager().canRequestPackageInstalls()) download(call);
        else finish(call, false);
    }

    /** Nothing newer is out: what the last update left can go. */
    @PluginMethod
    public void clean(PluginCall call) {
        empty(null);
        call.resolve();
    }

    private void empty(File keep) {
        File[] files = folder().listFiles();
        if (files == null) return;
        for (File file : files) if (!file.equals(keep)) file.delete();
    }

    private void finish(PluginCall call, boolean opened) {
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    private void download(PluginCall call) {
        String url = call.getString("url");
        String name = call.getString("name");
        String sha256 = call.getString("sha256");
        long size = call.getData().optLong("size");
        if (url == null || sha256 == null || name == null || name.contains("/") || size <= 0) {
            call.reject("Invalid update");
            return;
        }
        new Thread(() -> {
            File apk = new File(folder(), name);
            try {
                folder().mkdirs();
                empty(apk);
                if (!apk.exists() || !sha256.equals(hashOf(apk))) get(url, size, sha256, apk);
                Uri uri = FileProvider.getUriForFile(
                    getContext(),
                    getContext().getPackageName() + ".fileprovider",
                    apk
                );
                Intent intent = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getActivity().startActivity(intent);
                finish(call, true);
            } catch (Refused error) {
                call.reject(error.getMessage());
            } catch (IOException error) {
                boolean full = folder().getUsableSpace() < size;
                call.reject(full ? "There isn’t enough free space for the update." : BROKE_OFF);
            } catch (Exception error) {
                call.reject("The update couldn’t be opened.", error);
            }
        }, "apk-download").start();
    }

    /** A reason to show as it is. */
    private static class Refused extends Exception {

        Refused(String message) {
            super(message);
        }
    }

    /** The file only gets its name once it is exactly the one the list names. */
    private void get(String url, long size, String sha256, File to) throws Exception {
        File part = new File(to.getPath() + ".part");
        HttpURLConnection http = (HttpURLConnection) new URL(url).openConnection();
        http.setConnectTimeout(15_000);
        http.setReadTimeout(60_000);
        // The size shows the progress, so no compression on the way.
        http.setRequestProperty("Accept-Encoding", "identity");
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        long done = 0;
        int shown = 0;
        try {
            if (http.getResponseCode() != 200) throw new Refused(UNAVAILABLE);
            try (InputStream in = http.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buffer = new byte[64 * 1024];
                for (int n; (n = in.read(buffer)) > 0 && done <= size; ) {
                    done += n;
                    hash.update(buffer, 0, n);
                    out.write(buffer, 0, n);
                    int percent = (int) ((done * 100) / size);
                    if (percent == shown) continue;
                    shown = percent;
                    JSObject data = new JSObject();
                    data.put("done", Math.min(1, percent / 100.0));
                    notifyListeners("progress", data);
                }
            }
            if (done < size) throw new IOException("Cut off");
            if (done > size || !sha256.equals(hex(hash.digest()))) throw new Refused(DAMAGED);
            if (!part.renameTo(to)) throw new IOException("Rename failed");
        } finally {
            http.disconnect();
            part.delete();
        }
    }

    private static String hashOf(File file) throws Exception {
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(file)) {
            byte[] buffer = new byte[64 * 1024];
            for (int n; (n = in.read(buffer)) > 0; ) hash.update(buffer, 0, n);
        }
        return hex(hash.digest());
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder();
        for (byte b : bytes) out.append(String.format("%02x", b));
        return out.toString();
    }
}
