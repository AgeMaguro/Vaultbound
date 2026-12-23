package com.agemaguro.vaultbound;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Keeps the Claude API key encrypted with a key that never leaves the phone's secure storage.
 *  The page can set it but never read it back. */
class KeyStoreBox {
    private static final String ALIAS = "vaultbound_api";
    private final SharedPreferences prefs;

    KeyStoreBox(SharedPreferences prefs) {
        this.prefs = prefs;
    }

    boolean has() {
        return prefs.contains("api");
    }

    private SecretKey secret() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        SecretKey k = (SecretKey) ks.getKey(ALIAS, null);
        if (k != null) return k;
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
        return g.generateKey();
    }

    void save(String key) throws Exception {
        key = key.trim();
        if (!key.matches("[\\x21-\\x7e]{20,300}")) throw new Exception("That doesn't look like an API key. Copy the whole key and paste it again.");
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, secret());
        String iv = Base64.encodeToString(c.getIV(), Base64.NO_WRAP);
        String body = Base64.encodeToString(c.doFinal(key.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
        prefs.edit().putString("api", iv + ":" + body).apply();
    }

    String load() throws Exception {
        String saved = prefs.getString("api", null);
        if (saved == null) return null;
        try {
            String[] p = saved.split(":");
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, secret(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
            return new String(c.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception e) {
            throw new Exception("The saved API key can't be unlocked. Enter it again in Settings.");
        }
    }

    void clear() {
        prefs.edit().remove("api").apply();
    }
}
