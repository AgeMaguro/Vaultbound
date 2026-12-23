package com.agemaguro.vaultbound;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Sends a request to the Claude API and passes the reply on as it streams in.
 *  Sends "delta" (text), then "done" {stop, usage}, or "aierror" {status, message}. */
class ClaudeClient {
    interface Out {
        void reply(String id, String type, Object value);
    }

    private static final String API = "https://api.anthropic.com/v1/messages";
    private final Out out;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Map<String, HttpURLConnection> open = new ConcurrentHashMap<>();

    ClaudeClient(Out out) {
        this.out = out;
    }

    void send(String id, String key, String body) {
        pool.execute(() -> run(id, key, body));
    }

    void cancel(String id) {
        HttpURLConnection c = open.remove(id);
        if (c != null) pool.execute(c::disconnect);
    }

    void shutdown() {
        for (String id : open.keySet()) cancel(id);
        pool.shutdown();
    }

    private void error(String id, int status, String message) {
        try {
            out.reply(id, "aierror", new JSONObject().put("status", status).put("message", message));
        } catch (Exception ignored) {
        }
    }

    private void run(String id, String key, String body) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(API).openConnection();
            open.put(id, c);
            c.setRequestMethod("POST");
            c.setConnectTimeout(20000);
            c.setReadTimeout(120000);
            c.setDoOutput(true);
            c.setRequestProperty("content-type", "application/json");
            c.setRequestProperty("accept", "text/event-stream");
            c.setRequestProperty("anthropic-version", "2026-10-21");
            c.setRequestProperty("x-api-key", key);
            byte[] data = body.getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(data.length);
            try (OutputStream o = c.getOutputStream()) {
                o.write(data);
            }
            int status = c.getResponseCode();
            if (status != 200) {
                error(id, status, errorMessage(c.getErrorStream()));
                return;
            }
            stream(id, c.getInputStream());
        } catch (Exception e) {
            if (c != null && !open.containsKey(id)) {
                error(id, -1, "Stopped.");
            } else if (e instanceof UnknownHostException) {
                error(id, 0, "No internet connection.");
            } else if (e instanceof SocketTimeoutException) {
                error(id, 0, "Claude took too long to answer.");
            } else {
                error(id, 0, "The connection was lost" + (e.getMessage() == null ? "." : " (" + e.getMessage() + ")."));
            }
        } finally {
            open.remove(id);
            if (c != null) c.disconnect();
        }
    }

    private static String errorMessage(InputStream in) {
        if (in == null) return "";
        try {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] b = new byte[4096];
            for (int n; (n = in.read(b)) > 0 && buf.size() < 60000; ) buf.write(b, 0, n);
            String text = buf.toString("UTF-8");
            JSONObject err = new JSONObject(text).optJSONObject("error");
            return err == null ? "" : err.optString("message");
        } catch (Exception e) {
            return "";
        }
    }

    private void stream(String id, InputStream in) throws Exception {
        JSONObject usage = new JSONObject();
        String stop = null;
        try (BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            for (String line; (line = r.readLine()) != null; ) {
                if (!line.startsWith("data:")) continue;
                JSONObject ev = new JSONObject(line.substring(5).trim());
                switch (ev.optString("type")) {
                    case "message_start":
                        merge(usage, ev.getJSONObject("message").optJSONObject("usage"));
                        break;
                    case "content_block_delta": {
                        JSONObject d = ev.getJSONObject("delta");
                        if ("text_delta".equals(d.optString("type"))) out.reply(id, "delta", d.getString("text"));
                        break;
                    }
                    case "message_delta": {
                        JSONObject d = ev.getJSONObject("delta");
                        if (!d.isNull("stop_reason")) stop = d.getString("stop_reason");
                        merge(usage, ev.optJSONObject("usage"));
                        break;
                    }
                    case "error": {
                        JSONObject e = ev.optJSONObject("error");
                        boolean busy = e != null && "overloaded_error".equals(e.optString("type"));
                        error(id, busy ? 529 : 500, e == null ? "" : e.optString("message"));
                        return;
                    }
                    default:
                        break;                // ping, thinking and block markers
                }
            }
        }
        if (stop == null) throw new IOException("the reply was cut off");
        out.reply(id, "done", new JSONObject().put("stop", stop).put("usage", usage));
    }

    private static void merge(JSONObject into, JSONObject from) throws Exception {
        if (from == null) return;
        for (Iterator<String> i = from.keys(); i.hasNext(); ) {
            String k = i.next();
            if (from.get(k) instanceof Number) into.put(k, from.get(k));
        }
    }
}
