package com.agemaguro.vaultbound;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** The vault folder the user picked. Paths are relative, like "My Story/Places/Old Mill.md".
 *  Android only gives access to this one folder. Used from one background thread. */
class VaultFiles {
    private static final int MAX_FILES = 6000;
    private static final String[] COLUMNS = {
            Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE,
            Document.COLUMN_LAST_MODIFIED, Document.COLUMN_SIZE};

    private static class Entry {
        String id, name;
        boolean dir;
        long time, size;
    }

    private final ContentResolver resolver;
    private final Uri tree;
    private final String rootId;
    private final Map<String, String> ids = new HashMap<>();     // lower-case path -> document id

    VaultFiles(ContentResolver resolver, Uri tree) {
        this.resolver = resolver;
        this.tree = tree;
        this.rootId = DocumentsContract.getTreeDocumentId(tree);
    }

    private Uri uri(String id) {
        return DocumentsContract.buildDocumentUriUsingTree(tree, id);
    }

    String name() {
        try (Cursor c = resolver.query(uri(rootId), new String[]{Document.COLUMN_DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && c.getString(0) != null) return c.getString(0);
        } catch (Exception ignored) {
        }
        String tail = rootId.substring(rootId.lastIndexOf('/') + 1);
        return tail.substring(tail.indexOf(':') + 1);
    }

    private List<Entry> children(String dirId) throws IOException {
        List<Entry> out = new ArrayList<>();
        try (Cursor c = resolver.query(DocumentsContract.buildChildDocumentsUriUsingTree(tree, dirId), COLUMNS, null, null, null)) {
            if (c == null) throw new IOException("The vault folder can't be read. Choose it again in Settings.");
            while (c.moveToNext()) {
                Entry e = new Entry();
                e.id = c.getString(0);
                e.name = c.getString(1);
                e.dir = Document.MIME_TYPE_DIR.equals(c.getString(2));
                e.time = c.getLong(3);
                e.size = c.getLong(4);
                if (e.name != null) out.add(e);
            }
        }
        return out;
    }

    JSONArray list() throws Exception {
        ids.clear();
        JSONArray out = new JSONArray();
        walk(rootId, "", 0, out);
        return out;
    }

    private void walk(String dirId, String prefix, int depth, JSONArray out) throws Exception {
        for (Entry e : children(dirId)) {
            if (e.name.startsWith(".") || out.length() >= MAX_FILES) continue;     // .obsidian, .trash, .git
            String path = prefix + e.name;
            ids.put(path.toLowerCase(), e.id);
            if (e.dir) {
                if (depth < 10) walk(e.id, path + "/", depth + 1, out);
            } else {
                out.put(new JSONObject().put("path", path).put("mtime", e.time).put("size", e.size));
            }
        }
    }

    private static String[] parts(String path) throws IOException {
        String[] p = path.split("/");
        for (String s : p) {
            if (s.isEmpty() || s.startsWith(".")) throw new IOException("Bad file name: " + path);
        }
        return p;
    }

    /** Document id of a file or folder, or null when it isn't there. */
    private String find(String path) throws IOException {
        String known = ids.get(path.toLowerCase());
        if (known != null) return known;
        String at = rootId, sofar = "";
        for (String part : parts(path)) {
            sofar = sofar.isEmpty() ? part : sofar + "/" + part;
            String next = ids.get(sofar.toLowerCase());
            if (next == null) {
                for (Entry e : children(at)) {
                    if (e.name.equalsIgnoreCase(part)) next = e.id;
                }
                if (next == null) return null;
                ids.put(sofar.toLowerCase(), next);
            }
            at = next;
        }
        return at;
    }

    private void forget(String path) {
        String p = path.toLowerCase();
        ids.keySet().removeIf(k -> k.equals(p) || p.startsWith(k + "/"));
    }

    String read(String path) throws IOException {
        for (int attempt = 0; attempt < 2; attempt++) {
            String id = find(path);
            if (id == null) return null;
            try (InputStream in = resolver.openInputStream(uri(id))) {
                if (in == null) return null;
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] b = new byte[16384];
                for (int n; (n = in.read(b)) > 0; ) buf.write(b, 0, n);
                return buf.toString("UTF-8");
            } catch (FileNotFoundException | IllegalArgumentException | SecurityException gone) {
                forget(path);                 // moved or deleted in Obsidian: look again
            }
        }
        return null;
    }

    void write(String path, String text) throws IOException {
        for (int attempt = 0; ; attempt++) {
            try {
                String id = find(path);
                if (id == null) id = create(path);
                try (OutputStream out = resolver.openOutputStream(uri(id), "wt")) {
                    if (out == null) throw new IOException("Couldn't write " + path);
                    out.write(text.getBytes(StandardCharsets.UTF_8));
                }
                return;
            } catch (FileNotFoundException | IllegalArgumentException | SecurityException gone) {
                forget(path);
                if (attempt > 0) throw new IOException("Couldn't write " + path + ". Is the vault folder still there?");
            }
        }
    }

    private String create(String path) throws IOException {
        String[] p = parts(path);
        String at = rootId, sofar = "";
        for (int i = 0; i < p.length; i++) {
            sofar = i == 0 ? p[0] : sofar + "/" + p[i];
            String id = find(sofar);
            if (id == null) {
                // octet-stream keeps the name exactly as given (Android would otherwise add an extension)
                String mime = i < p.length - 1 ? Document.MIME_TYPE_DIR : "application/octet-stream";
                Uri made = DocumentsContract.createDocument(resolver, uri(at), mime, p[i]);
                if (made == null) throw new IOException("Couldn't create " + sofar);
                id = DocumentsContract.getDocumentId(made);
                ids.put(sofar.toLowerCase(), id);
            }
            at = id;
        }
        return at;
    }

    void remove(String path) throws IOException {
        String id = find(path);
        if (id == null) return;
        try {
            DocumentsContract.deleteDocument(resolver, uri(id));
        } catch (FileNotFoundException | IllegalArgumentException already) {
            // nothing left to delete
        }
        forget(path);
    }
}
