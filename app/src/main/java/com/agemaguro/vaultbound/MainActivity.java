package com.agemaguro.vaultbound;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Shows the app (assets/index.html) and gives it three things a web page can't do:
 *  read and write the chosen vault folder, keep the API key encrypted, and talk to Claude. */
public class MainActivity extends Activity {
    private static final int PICK_VAULT = 41;

    private WebView web;
    private SharedPreferences prefs;
    private VaultFiles vault;                 // null until a folder is chosen
    private KeyStoreBox keys;
    private ClaudeClient claude;
    private Updater updater;
    private String pickCallId;
    private final ExecutorService files = Executors.newSingleThreadExecutor();   // one at a time, in order

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("vaultbound", MODE_PRIVATE);
        keys = new KeyStoreBox(prefs);
        claude = new ClaudeClient(this::reply);
        updater = new Updater(this, this::reply);
        openSavedVault();

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#141B2D"));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowContentAccess(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return true;                  // the page never navigates away
            }
        });
        web.addJavascriptInterface(new Bridge(), "Native");
        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");
    }

    private void openSavedVault() {
        String saved = prefs.getString("vault", null);
        if (saved == null) return;
        Uri tree = Uri.parse(saved);
        for (android.content.UriPermission p : getContentResolver().getPersistedUriPermissions()) {
            if (p.getUri().equals(tree) && p.isReadPermission() && p.isWritePermission()) {
                vault = new VaultFiles(getContentResolver(), tree);
                return;
            }
        }
    }

    /** Hand a result to the page: window.__native(id, type, value). */
    void reply(String id, String type, Object value) {
        String json = value instanceof String ? JSONObject.quote((String) value) : String.valueOf(value);
        String js = "window.__native(" + JSONObject.quote(id) + "," + JSONObject.quote(type) + "," + json + ")";
        runOnUiThread(() -> { if (web != null) web.evaluateJavascript(js, null); });
    }

    private void fail(String id, Exception e) {
        String m = e.getMessage();
        reply(id, "error", m == null || m.isEmpty() ? e.getClass().getSimpleName() : m);
    }

    private JSONObject info() throws Exception {
        String version = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        return new JSONObject()
                .put("vault", vault == null ? JSONObject.NULL : vault.name())
                .put("hasKey", keys.has())
                .put("version", version);
    }

    private class Bridge {
        @JavascriptInterface
        public void call(String id, String method, String argsJson) {
            files.execute(() -> {
                try {
                    handle(id, method, new JSONObject(argsJson));
                } catch (Exception e) {
                    fail(id, e);
                }
            });
        }
    }

    private void handle(String id, String method, JSONObject a) throws Exception {
        switch (method) {
            case "info":
                reply(id, "ok", info());
                return;
            case "pickVault":
                runOnUiThread(() -> {
                    pickCallId = id;
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                            | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
                    try {
                        startActivityForResult(i, PICK_VAULT);
                    } catch (Exception e) {
                        pickCallId = null;
                        fail(id, e);
                    }
                });
                return;
            case "list":
                reply(id, "ok", needVault().list());
                return;
            case "readMany": {
                JSONArray paths = a.getJSONArray("paths");
                JSONObject out = new JSONObject();
                for (int i = 0; i < paths.length(); i++) {
                    String text = needVault().read(paths.getString(i));
                    if (text != null) out.put(paths.getString(i), text);
                }
                reply(id, "ok", out);
                return;
            }
            case "write":
                needVault().write(a.getString("path"), a.getString("text"));
                reply(id, "ok", true);
                return;
            case "remove":
                needVault().remove(a.getString("path"));
                reply(id, "ok", true);
                return;
            case "setKey":
                keys.save(a.getString("key"));
                reply(id, "ok", info());
                return;
            case "clearKey":
                keys.clear();
                reply(id, "ok", info());
                return;
            case "ai": {
                String key = keys.load();
                if (key == null) throw new Exception("Add your Claude API key in Settings first.");
                claude.send(id, key, a.getString("body"));
                return;
            }
            case "cancel":
                claude.cancel(a.getString("id"));
                reply(id, "ok", true);
                return;
            case "updateCheck":
                updater.check(id);
                return;
            case "updateInstall":
                runOnUiThread(() -> updater.install(id));
                return;
            case "openNote": {
                Uri u = Uri.parse("obsidian://open?vault=" + Uri.encode(needVault().name()) + "&file=" + Uri.encode(a.getString("path")));
                openOutside(id, u, "Obsidian isn't installed, or this folder isn't open in it as a vault.");
                return;
            }
            case "openConsole":
                openOutside(id, Uri.parse("https://platform.claude.com/settings/keys"), "No browser found.");
                return;
            case "bars": {
                int color = Color.parseColor(a.getString("color"));
                boolean light = a.getBoolean("light");
                runOnUiThread(() -> {
                    getWindow().setStatusBarColor(color);
                    getWindow().setNavigationBarColor(color);
                    web.setBackgroundColor(color);
                    getWindow().getDecorView().setSystemUiVisibility(light
                            ? View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0);
                });
                reply(id, "ok", true);
                return;
            }
            default:
                throw new Exception("Unknown request: " + method);
        }
    }

    private void openOutside(String id, Uri uri, String problem) {
        runOnUiThread(() -> {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
                reply(id, "ok", true);
            } catch (Exception e) {
                reply(id, "error", problem);
            }
        });
    }

    private VaultFiles needVault() throws Exception {
        if (vault == null) throw new Exception("Choose your vault folder first.");
        return vault;
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != PICK_VAULT || pickCallId == null) return;
        String id = pickCallId;
        pickCallId = null;
        Uri tree = result == RESULT_OK && data != null ? data.getData() : null;
        files.execute(() -> {
            try {
                if (tree != null) {
                    getContentResolver().takePersistableUriPermission(tree,
                            Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                    vault = new VaultFiles(getContentResolver(), tree);
                    prefs.edit().putString("vault", tree.toString()).apply();
                }
                reply(id, "ok", info());
            } catch (Exception e) {
                fail(id, e);
            }
        });
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.__back ? window.__back() : false", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override
    protected void onDestroy() {
        claude.shutdown();
        updater.release();
        files.shutdown();
        WebView w = web;
        web = null;
        if (w != null) w.destroy();
        super.onDestroy();
    }
}
