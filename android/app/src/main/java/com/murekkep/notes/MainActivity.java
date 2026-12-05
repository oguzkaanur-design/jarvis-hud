package com.murekkep.notes;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.ContentValues;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.StatFs;
import android.provider.MediaStore;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.text.InputType;
import android.view.Gravity;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.OutputStream;
import java.util.ArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Mürekkep'in Android kabuğu: uygulama kendi alan adından yüklendiği için
 * oturum çerezi ve senkronizasyon aynı kaynakta çalışır. Güncellemeler sunucuda
 * yapılır, uygulamayı yeniden kurmak gerekmez.
 */
public class MainActivity extends Activity {
    static final String APP_URL = "https://murekkep-2lpe3f-preview.freebuff.page/";
    /**
     * Bu kabuk "sadece notlar" uygulamasıdır: aynı site, ama `?app=notes`
     * ile açılır. Web tarafı bu bayrakla Jarvis HUD'ını (ana ekran, arama,
     * takvim, finans, alışveriş, Drive) hiç göstermez; açılış not listesidir.
     */
    static final String NOTES_ONLY = "app=notes";
    static final String START_URL = APP_URL + "?" + NOTES_ONLY;
    /** Korb is its own app; Alışveriş opens it instead of living in this WebView. */
    private static final String KORB_PACKAGE = "com.shoppingapp";
    private static final String KORB_ACTIVITY = "com.shoppingapp.MainActivity";
    private static final int FILE_PICK = 1001;
    private static final int MIC_REQUEST = 1002;
    private static final int NOTIFY_REQUEST = 1003;
    private static final int VOICE_COMMAND_REQUEST = 1004;

    private WebView web;
    private ValueCallback<Uri[]> pendingFiles;
    /** The WebView's mic request, held while Android shows its own prompt. */
    private PermissionRequest pendingMic;
    /** The phone's own SpeechRecognizer, used when WebView recording fails. */
    private SpeechRecognizer dictation;
    /** True while the page waits for the microphone permission to dictate. */
    private boolean pendingDictation = false;
    private OnBackInvokedCallback backCallback;
    /** True while the web app has a note, panel or menu open. */
    private volatile boolean backAvailable = false;
    private boolean backPending = false;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        // Opening the reminder's notification also silences an alarm ringtone.
        AlarmRing.stop();

        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setAllowFileAccess(false);
        // Dosya seçiciden dönen fotoğraf/PDF bir content:// adresiyle gelir;
        // içerik erişimi kapalıyken WebView bu dosyayı okuyamıyor ve seçim
        // sessizce kayboluyordu. Adres yalnızca seçicinin verdiği dosya için
        // kullanılır, uygulama kendi sayfalarını https üzerinden yükler.
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setBackgroundColor(0xFFF2EEE6);

        // Oturum çerezi uygulama kapanınca da kalsın.
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, true);
        cookies.flush();

        // PDF, TXT ve yedek dosyaları web tarafında blob olarak üretilir;
        // WebView blob indiremediği için dosyayı burada İndirilenler'e yazıyoruz.
        web.addJavascriptInterface(new FileBridge(), "MurekkepNative");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    if (uri.toString().startsWith(APP_URL)) return false;
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    return true;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                    // mailto:, tel: and friends may have no handler installed.
                }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(
                    WebView view,
                    ValueCallback<Uri[]> callback,
                    FileChooserParams params) {
                if (pendingFiles != null) pendingFiles.onReceiveValue(null);
                pendingFiles = callback;
                Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                /*
                 * Follow the page's own file input instead of a fixed image/PDF
                 * list. Ayarlar → Yedekleme imports .zip/.tgz archives, and the
                 * hardcoded filter hid those files, so the Google Keep import
                 * could never choose its archive on the phone.
                 */
                String[] asked = params.getAcceptTypes();
                ArrayList<String> types = new ArrayList<>();
                boolean any = asked == null || asked.length == 0;
                if (asked != null) {
                    for (String entry : asked) {
                        if (entry == null) continue;
                        for (String piece : entry.split(",")) {
                            String type = piece.trim();
                            if (type.isEmpty()) continue;
                            // "*/*" and extension-style entries accept anything.
                            if ("*/*".equals(type) || type.startsWith(".")) any = true;
                            else types.add(type);
                        }
                    }
                }
                if (any || types.isEmpty()) {
                    pick.setType("*/*");
                } else {
                    pick.setType(types.get(0));
                    pick.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
                }
                try {
                    startActivityForResult(Intent.createChooser(pick, "Dosya seç"), FILE_PICK);
                } catch (Exception error) {
                    pendingFiles = null;
                    return false;
                }
                return true;
            }

            /**
             * WebView's getUserMedia asks here instead of showing a browser
             * prompt. Hold the request and let Android's runtime dialog decide;
             * granting it is what makes the phone's microphone usable.
             */
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    boolean audio = false;
                    for (String resource : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) {
                            audio = true;
                        }
                    }
                    if (!audio) {
                        request.deny();
                        return;
                    }
                    if (checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                            == PackageManager.PERMISSION_GRANTED) {
                        request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    } else {
                        pendingMic = request;
                        requestPermissions(
                                new String[]{Manifest.permission.RECORD_AUDIO}, MIC_REQUEST);
                    }
                });
            }
        });

        FrameLayout shell = new FrameLayout(this);
        shell.addView(web, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(shell);

        // Android 13+ gesture back goes through the predictive back dispatcher;
        // registering it keeps the same close-a-layer-first behaviour there.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backCallback = this::handleBack;
            getOnBackInvokedDispatcher()
                    .registerOnBackInvokedCallback(
                            OnBackInvokedDispatcher.PRIORITY_DEFAULT, backCallback);
        }

        String start = startUrlFrom(getIntent());
        if (state == null) web.loadUrl(start != null ? start : START_URL);
        else {
            web.restoreState(state);
            if (start != null) web.loadUrl(start);
        }
    }

    /**
     * “Paylaş → Mürekkep” metni ve “Hızlı not” kısayolu aynı yakalama paneline
     * gider. Bir hatırlatıcı bildirimi de notu açmak için ?open= parametresini
     * taşır; ikisi de aynı adres üzerinden web tarafına bırakılır.
     */
    private String startUrlFrom(Intent intent) {
        if (intent == null) return null;
        if (Intent.ACTION_SEND.equals(intent.getAction())) {
            String type = intent.getType();
            if (type == null || !type.startsWith("text/")) return null;
            String shared = intent.getStringExtra(Intent.EXTRA_TEXT);
            if (shared == null || shared.trim().isEmpty()) return null;
            String clipped = shared.length() > 4000 ? shared.substring(0, 4000) : shared;
            return APP_URL + "?" + NOTES_ONLY + "&capture=1&text=" + Uri.encode(clipped);
        }
        Uri data = intent.getData();
        if (data != null && data.toString().startsWith(APP_URL)) {
            return data.toString();
        }
        String note = intent.getStringExtra("note");
        if (note != null && !note.isEmpty()) {
            return APP_URL + "?" + NOTES_ONLY + "&open=" + Uri.encode(note);
        }
        return null;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        AlarmRing.stop();
        String start = startUrlFrom(intent);
        if (start != null && web != null) web.loadUrl(start);
    }

    private class FileBridge {
        /**
         * The web app says whether back would close a note, panel or menu.
         * Keeping it natively avoids a race where a slow JavaScript answer
         * lets the activity finish while a note is still on screen.
         */
        @JavascriptInterface
        public void setBackAvailable(boolean available) {
            backAvailable = available;
        }

        /**
         * The page's Alışveriş buttons call this: Korb's list, corner dates and
         * theme live in the Korb app, so this shell opens that activity in the
         * same task and lets back come straight back here. The return value is
         * "ok" or an "error:…" code the page can show.
         */
        @JavascriptInterface
        public String openShopping() {
            if (!korbInstalled()) {
                runOnUiThread(() -> Toast.makeText(
                        MainActivity.this,
                        "Korb (com.shoppingapp) bu telefonda kurulu değil.",
                        Toast.LENGTH_LONG).show());
                return "error:not-installed";
            }
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent().setComponent(
                            new ComponentName(KORB_PACKAGE, KORB_ACTIVITY)));
                } catch (Exception error) {
                    Toast.makeText(
                            MainActivity.this,
                            "Korb açılamadı. Uygulamaları güncelleyip tekrar dene.",
                            Toast.LENGTH_LONG).show();
                }
            });
            return "ok";
        }

        /** Battery, RAM, internal storage and core count for the HUD widget. */
        @JavascriptInterface
        public String systemStats() {
            JSONObject out = new JSONObject();
            try {
                Intent battery = registerReceiver(
                        null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
                if (battery != null) {
                    int level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                    int scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, -1);
                    if (level >= 0 && scale > 0) {
                        out.put("battery", Math.round(level * 100f / scale));
                    }
                    int status = battery.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
                    out.put("charging",
                            status == BatteryManager.BATTERY_STATUS_CHARGING
                                    || status == BatteryManager.BATTERY_STATUS_FULL);
                }
                ActivityManager activity =
                        (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
                if (activity != null) {
                    ActivityManager.MemoryInfo memory = new ActivityManager.MemoryInfo();
                    activity.getMemoryInfo(memory);
                    out.put("ramTotal", memory.totalMem);
                    out.put("ramFree", memory.availMem);
                }
                StatFs disk = new StatFs(Environment.getDataDirectory().getPath());
                out.put("diskTotal", disk.getTotalBytes());
                out.put("diskFree", disk.getAvailableBytes());
                out.put("cpuCores", Runtime.getRuntime().availableProcessors());
            } catch (Exception ignored) {
                // A restricted OEM build simply gets a partial payload.
            }
            return out.toString();
        }

        /** Replaces all scheduled note reminders with the web app's list. */
        @JavascriptInterface
        public int syncReminders(String json) {
            return Reminders.sync(MainActivity.this, json);
        }

        @JavascriptInterface
        public void cancelReminder(String noteId) {
            Reminders.cancel(MainActivity.this, noteId);
        }

        /** Snoozes applied from the notification, consumed by the page once. */
        @JavascriptInterface
        public String takeReminderSnoozes() {
            return Reminders.takeSnoozes(MainActivity.this);
        }

        /** Android 13+ needs its own notification permission; ask from here. */
        @JavascriptInterface
        public void requestNotifications() {
            runOnUiThread(() -> {
                Reminders.ensureChannel(MainActivity.this);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(
                            new String[]{Manifest.permission.POST_NOTIFICATIONS},
                            NOTIFY_REQUEST);
                }
            });
        }

        @JavascriptInterface
        public boolean notificationsAllowed() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
            return checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED;
        }

        /** True when the phone already granted the microphone. */
        @JavascriptInterface
        public boolean microphoneAllowed() {
            return checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED;
        }

        /** Asks Android for the microphone; the page retries once it is granted. */
        @JavascriptInterface
        public void requestMicrophone() {
            runOnUiThread(() -> {
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                        == PackageManager.PERMISSION_GRANTED) {
                    tellMicGranted();
                    return;
                }
                requestPermissions(
                        new String[]{Manifest.permission.RECORD_AUDIO}, MIC_REQUEST);
            });
        }

        /** True when Android has a speech recognition service to dictate with. */
        @JavascriptInterface
        public boolean dictationAvailable() {
            return SpeechRecognizer.isRecognitionAvailable(MainActivity.this);
        }

        /**
         * Starts the phone's own recognizer for the note body. Partial results
         * stream to the page, so speech appears while the user is talking and
         * no audio clip has to leave the device.
         * Returns "ok", "permission" or an "error:…" code.
         */
        @JavascriptInterface
        public String startDictation() {
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED) {
                pendingDictation = true;
                runOnUiThread(() -> requestPermissions(
                        new String[]{Manifest.permission.RECORD_AUDIO}, MIC_REQUEST));
                return "permission";
            }
            if (!SpeechRecognizer.isRecognitionAvailable(MainActivity.this)) {
                return "error:unavailable";
            }
            pendingDictation = false;
            runOnUiThread(MainActivity.this::startDictationListening);
            return "ok";
        }

        /** Stops listening; the recognizer answers with the final transcript. */
        @JavascriptInterface
        public void stopDictation() {
            runOnUiThread(() -> {
                if (dictation != null) dictation.stopListening();
            });
        }

        /** Abandons the session without inserting anything. */
        @JavascriptInterface
        public void cancelDictation() {
            runOnUiThread(() -> {
                pendingDictation = false;
                if (dictation != null) dictation.cancel();
                stopDictationListening();
            });
        }

        /**
         * WebView getUserMedia grants the permission but on some phones never
         * starts an audio source. Recording here uses the phone's own recorder
         * and returns the clip to the page for transcription.
         */
        @JavascriptInterface
        public String startVoiceRecording() {
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED) {
                return "permission";
            }
            CountDownLatch latch = new CountDownLatch(1);
            String[] result = {"error:empty"};
            runOnUiThread(() -> {
                result[0] = VoiceRecorder.start(MainActivity.this);
                latch.countDown();
            });
            try {
                latch.await(3, TimeUnit.SECONDS);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
            return result[0];
        }

        /** Stops the clip and returns it as base64, or an "error:…" code. */
        @JavascriptInterface
        public String stopVoiceRecording() {
            CountDownLatch latch = new CountDownLatch(1);
            String[] result = {"error:empty"};
            runOnUiThread(() -> {
                result[0] = VoiceRecorder.stop();
                latch.countDown();
            });
            try {
                latch.await(10, TimeUnit.SECONDS);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
            return result[0];
        }

        /** The sheet was closed; throw the clip away instead of uploading it. */
        @JavascriptInterface
        public void cancelVoiceRecording() {
            runOnUiThread(VoiceRecorder::stopQuietly);
        }

        /** Where a permanently denied microphone can be enabled again. */
        @JavascriptInterface
        public void openAppSettings() {
            runOnUiThread(() -> {
                Intent settings = new Intent(
                        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + getPackageName()));
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                try {
                    startActivity(settings);
                } catch (Exception ignored) {
                    // Some OEMs hide the details page; there is nowhere else to go.
                }
            });
        }

        /** Writes a base64 file from the web app into the public Downloads folder. */
        @JavascriptInterface
        public String saveFile(String name, String mime, String base64) {
            try {
                byte[] bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, name);
                values.put(MediaStore.Downloads.MIME_TYPE, mime);
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                Uri uri = getContentResolver()
                        .insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) return "error:no-uri";
                try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                    if (out == null) return "error:no-stream";
                    out.write(bytes);
                    out.flush();
                }
                values.clear();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                getContentResolver().update(uri, values, null, null);
                runOnUiThread(() -> Toast
                        .makeText(MainActivity.this, "İndirilenler: " + name, Toast.LENGTH_SHORT)
                        .show());
                return "ok";
            } catch (Exception error) {
                return "error:" + error;
            }
        }
    }

    /** Calls one page expression; the page decides what to do with it. */
    private void callPage(String expression) {
        if (web == null) return;
        web.evaluateJavascript(expression, null);
    }

    /** Sends a partial (final=false) or the finished transcript to the note. */
    private void sendDictation(String text, boolean finalResult) {
        callPage("window.murekkepDictation&&window.murekkepDictation("
                + JSONObject.quote(text) + "," + finalResult + ")");
    }

    /** The best transcript in a recognizer bundle, or an empty string. */
    private String dictationText(Bundle results) {
        if (results == null) return "";
        ArrayList<String> matches = results.getStringArrayList(
                SpeechRecognizer.RESULTS_RECOGNITION);
        if (matches == null || matches.isEmpty()) return "";
        String best = matches.get(0);
        return best == null ? "" : best.trim();
    }

    /** SpeechRecognizer error codes become the page's own short names. */
    private void sendDictationError(int code) {
        String name;
        switch (code) {
            case SpeechRecognizer.ERROR_NO_MATCH: name = "no-match"; break;
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT: name = "timeout"; break;
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS: name = "permission"; break;
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY: name = "busy"; break;
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT: name = "network"; break;
            case SpeechRecognizer.ERROR_SERVER: name = "server"; break;
            default: name = "client";
        }
        callPage("window.murekkepDictationError&&window.murekkepDictationError("
                + JSONObject.quote("error:" + name) + ")");
    }

    /**
     * One recognizer per session: Android rejects a reused instance, and the
     * partials arrive only when EXTRA_PARTIAL_RESULTS is asked for.
     */
    private void startDictationListening() {
        stopDictationListening();
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            callPage("window.murekkepDictationError&&window.murekkepDictationError("
                    + JSONObject.quote("error:unavailable") + ")");
            return;
        }
        dictation = SpeechRecognizer.createSpeechRecognizer(this);
        dictation.setRecognitionListener(new RecognitionListener() {
            @Override
            public void onReadyForSpeech(Bundle params) {
                callPage("window.murekkepDictationState&&window.murekkepDictationState('ready')");
            }

            @Override
            public void onBeginningOfSpeech() {}

            @Override
            public void onRmsChanged(float rms) {}

            @Override
            public void onBufferReceived(byte[] buffer) {}

            @Override
            public void onEndOfSpeech() {}

            @Override
            public void onError(int error) {
                sendDictationError(error);
                stopDictationListening();
            }

            @Override
            public void onResults(Bundle results) {
                sendDictation(dictationText(results), true);
            }

            @Override
            public void onPartialResults(Bundle partial) {
                String text = dictationText(partial);
                if (!text.isEmpty()) sendDictation(text, false);
            }

            @Override
            public void onEvent(int eventType, Bundle params) {}
        });
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(
                RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "tr-TR");
        intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, getPackageName());
        try {
            dictation.startListening(intent);
        } catch (Exception error) {
            stopDictationListening();
            callPage("window.murekkepDictationError&&window.murekkepDictationError("
                    + JSONObject.quote("error:start") + ")");
        }
    }

    /** Releases the recognizer; the next session creates a fresh one. */
    private void stopDictationListening() {
        if (dictation == null) return;
        dictation.destroy();
        dictation = null;
    }

    /** Opens the platform recognizer; no new API key or paid service involved. */
    private void startVoiceCommand() {
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(
                RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "tr-TR");
        intent.putExtra(
                RecognizerIntent.EXTRA_PROMPT,
                "Not oluştur veya zamanlayıcı başlat…");
        intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        try {
            startActivityForResult(intent, VOICE_COMMAND_REQUEST);
        } catch (ActivityNotFoundException error) {
            showTextFallback(
                    "Bu telefonda ses tanıma uygulaması yok. Komutu yazarak deneyebilirsin.");
        }
    }

    /**
     * The fallback is a normal in-app text field. It is also reachable by
     * long-pressing the voice button when the platform recognizer is missing,
     * denied or simply mishears the command.
     */
    private void showTextFallback(String reason) {
        EditText input = new EditText(this);
        input.setHint("Örn. not oluştur: yarın toplantı");
        input.setInputType(
                InputType.TYPE_CLASS_TEXT
                        | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
                        | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
        input.setMinLines(2);
        input.setMaxLines(4);
        FrameLayout holder = new FrameLayout(this);
        holder.setPadding(dp(20), dp(8), dp(20), 0);
        holder.addView(input, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.WRAP_CONTENT));

        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Sesli komut · yazarak dene")
                .setMessage(reason)
                .setView(holder)
                .setNegativeButton("Vazgeç", null)
                .setPositiveButton("Devam", null)
                .create();
        dialog.setOnShowListener(ignored -> {
            dialog.getWindow().setSoftInputMode(
                    WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
            input.requestFocus();
            dialog.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener(view -> {
                String typed = input.getText().toString().trim();
                if (typed.isEmpty()) {
                    input.setError("Bir komut yaz.");
                    return;
                }
                dialog.dismiss();
                handleVoiceTranscript(typed);
            });
        });
        dialog.show();
    }

    /** Nothing is saved or started until the user presses Onayla below. */
    private void handleVoiceTranscript(String heard) {
        VoiceCommand command = VoiceCommand.parse(heard);
        if (!command.isRecognized()) {
            new AlertDialog.Builder(this)
                    .setTitle("Komut anlaşılmadı")
                    .setMessage("Duyduğum metin:\n\"" + command.transcript
                            + "\"\n\nDesteklenen komutlar:\n"
                            + "• not oluştur: <not metni>\n"
                            + "• zamanlayıcı başlat 5 dakika")
                    .setNegativeButton("Kapat", null)
                    .setPositiveButton("Yazarak dene",
                            (dialog, which) -> showTextFallback(
                                    "Komutu yazarak yeniden dene."))
                    .show();
            return;
        }

        String message = "Duyduğum metin:\n\"" + command.transcript
                + "\"\n\nKomut: " + command.label();
        if (command.kind == VoiceCommand.Kind.NOTE && !command.text.isEmpty()) {
            message += "\nNot: " + command.text;
        }
        new AlertDialog.Builder(this)
                .setTitle("Sesli komutu onayla")
                .setMessage(message)
                .setNegativeButton("Vazgeç", null)
                .setNeutralButton("Yazarak düzelt",
                        (dialog, which) -> showTextFallback(
                                "Komutu düzelterek yeniden dene."))
                .setPositiveButton("Onayla",
                        (dialog, which) -> executeVoiceCommand(command))
                .show();
    }

    /**
     * The actual note/timer work lives in the web app, where those actions
     * already exist and sync with the account. If that page is too old to
     * expose the handler, nothing is written and the user gets a clear error.
     */
    private void executeVoiceCommand(VoiceCommand command) {
        if (web == null) return;
        try {
            JSONObject payload = new JSONObject();
            payload.put("action",
                    command.kind == VoiceCommand.Kind.NOTE ? "note" : "timer");
            if (command.kind == VoiceCommand.Kind.NOTE) {
                payload.put("text", command.text);
            } else if (command.minutes > 0) {
                payload.put("minutes", command.minutes);
            }
            String script = "(function(){try{"
                    + "var f=window.murekkepVoiceCommand;"
                    + "if(typeof f!=='function')return 'error:web-not-ready';"
                    + "return String(f(" + JSONObject.quote(payload.toString())
                    + ")||'')}catch(e){return 'error:'+e}})()";
            web.evaluateJavascript(script, value -> {
                String result = value == null ? "" : value.replace("\"", "");
                if (result.startsWith("ok")) {
                    Toast.makeText(
                            MainActivity.this,
                            command.kind == VoiceCommand.Kind.NOTE
                                    ? "Not oluşturuldu"
                                    : "Zamanlayıcı başlatıldı",
                            Toast.LENGTH_SHORT).show();
                } else {
                    Toast.makeText(
                            MainActivity.this,
                            "Komut uygulanamadı; sayfayı yenileyip tekrar dene.",
                            Toast.LENGTH_LONG).show();
                }
            });
        } catch (Exception error) {
            Toast.makeText(
                    this, "Komut gönderilemedi.", Toast.LENGTH_SHORT).show();
        }
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    @Override
    public void onRequestPermissionsResult(
            int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == MIC_REQUEST) {
            PermissionRequest request = pendingMic;
            pendingMic = null;
            boolean granted = grantResults.length > 0
                    && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (request != null) {
                if (granted) {
                    try {
                        request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    } catch (Exception ignored) {
                        // The page may have cancelled the request meanwhile.
                    }
                } else {
                    request.deny();
                }
            }
            if (granted) tellMicGranted();
            // The page retries startDictation once the permission is granted;
            // starting here too would create and destroy a second session.
            if (!granted && pendingDictation) {
                sendDictationError(SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS);
            }
            pendingDictation = false;
            return;
        }
        if (requestCode == NOTIFY_REQUEST) {
            Reminders.ensureChannel(this);
            Reminders.reschedule(this);
            return;
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == VOICE_COMMAND_REQUEST) {
            if (resultCode == RESULT_OK && data != null) {
                ArrayList<String> matches = data.getStringArrayListExtra(
                        RecognizerIntent.EXTRA_RESULTS);
                String heard = matches == null || matches.isEmpty()
                        ? "" : matches.get(0);
                if (heard.trim().isEmpty()) {
                    showTextFallback(
                            "Ses duyulamadı. Komutu yazarak deneyebilirsin.");
                } else {
                    handleVoiceTranscript(heard);
                }
            } else if (resultCode != RESULT_CANCELED) {
                showTextFallback(
                        "Ses tanınamadı. Komutu yazarak deneyebilirsin.");
            }
            return;
        }
        if (requestCode == FILE_PICK) {
            if (pendingFiles == null) return;
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int count = data.getClipData().getItemCount();
                    result = new Uri[count];
                    for (int i = 0; i < count; i += 1) {
                        result[i] = data.getClipData().getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    result = new Uri[]{data.getData()};
                }
            }
            pendingFiles.onReceiveValue(result);
            pendingFiles = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    /** Android 11+ hides other packages unless the manifest declares them. */
    private boolean korbInstalled() {
        try {
            getPackageManager().getPackageInfo(KORB_PACKAGE, 0);
            return true;
        } catch (Exception missing) {
            return false;
        }
    }

    /** Lets the page start recording as soon as the permission is granted. */
    private void tellMicGranted() {
        if (web == null) return;
        web.evaluateJavascript(
                "window.dispatchEvent(new Event('murekkep:mic-granted'))", null);
    }

    /**
     * Uygulama tek sayfa olduğu için tarayıcı geçmişi hep tek kayıt tutuyor;
     * geri tuşu bu yüzden uygulamayı hemen kapatıyordu. Artık açık not, panel
     * veya menü varsa önce onu kapatıyoruz; kapatacak bir şey kalmadıysa ve
     * sayfa da “katman yok” derse uygulama normal şekilde kapanıyor. Kararı
     * iki kaynak veriyor: web tarafındaki murekkepBack ve yerel bayrak. İkisi
     * de katman yok demeden uygulama kapanmaz.
     */
    private void handleBack() {
        if (web == null) {
            finish();
            return;
        }
        if (backPending) return;
        backPending = true;
        web.evaluateJavascript(
                "(function(){try{return window.murekkepBack?window.murekkepBack():false}catch(e){return false}})()",
                value -> {
                    backPending = false;
                    if ("true".equals(value)) return;
                    if (backAvailable) return;
                    finish();
                });
    }

    @Override
    public void onBackPressed() {
        handleBack();
    }

    @Override
    protected void onPause() {
        super.onPause();
        // A recognizer must not keep the microphone while the app is hidden,
        // and a permission dialog left behind must not start one later. The
        // page commits what it already heard (or drops the empty placeholder)
        // when it sees "paused".
        if (dictation != null || pendingDictation) {
            pendingDictation = false;
            if (dictation != null) {
                dictation.cancel();
                stopDictationListening();
            }
            callPage("window.murekkepDictationState&&window.murekkepDictationState('paused')");
        }
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onDestroy() {
        if (backCallback != null) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCallback);
            backCallback = null;
        }
        stopDictationListening();
        VoiceRecorder.stopQuietly();
        AlarmRing.stop();
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
