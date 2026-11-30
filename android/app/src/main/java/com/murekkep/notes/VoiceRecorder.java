package com.murekkep.notes;

import android.content.Context;
import android.media.MediaRecorder;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;

/**
 * Records the voice note with the phone's own recorder instead of the WebView's
 * getUserMedia. Some WebViews grant the microphone permission and still fail to
 * start an audio source ("Mikrofon açılamadı"), so the shell records here and
 * hands the clip to the page, which sends it to the Worker for transcription.
 */
final class VoiceRecorder {
    static final String OK = "ok";

    private static MediaRecorder recorder;
    private static File file;

    private VoiceRecorder() {}

    /** Starts a clip; must run on the UI thread (the bridge marshals it there). */
    static synchronized String start(Context context) {
        stopQuietly();
        File target = new File(context.getCacheDir(), "ses-kaydi.m4a");
        MediaRecorder next = new MediaRecorder();
        try {
            next.setAudioSource(MediaRecorder.AudioSource.MIC);
            next.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            next.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            next.setAudioChannels(1);
            next.setAudioSamplingRate(16000);
            next.setAudioEncodingBitRate(32000);
            next.setOutputFile(target.getAbsolutePath());
            next.prepare();
            next.start();
        } catch (Exception error) {
            try {
                next.release();
            } catch (Exception ignored) {
                // Nothing was acquired; there is nothing else to release.
            }
            return "error:" + error.getClass().getSimpleName();
        }
        recorder = next;
        file = target;
        return OK;
    }

    /** Stops the clip and returns it as base64, or an "error:" code. */
    static synchronized String stop() {
        MediaRecorder current = recorder;
        File target = file;
        recorder = null;
        file = null;
        if (current == null || target == null) return "error:empty";

        boolean shortClip = false;
        try {
            current.stop();
        } catch (RuntimeException error) {
            // MediaRecorder throws when the clip is shorter than a frame.
            shortClip = true;
        } finally {
            try {
                current.release();
            } catch (Exception ignored) {
                // The recorder state is already gone.
            }
        }
        if (shortClip) {
            target.delete();
            return "error:short";
        }

        String encoded;
        try (FileInputStream in = new FileInputStream(target);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) > 0) out.write(buffer, 0, read);
            encoded = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Exception error) {
            target.delete();
            return "error:" + error.getClass().getSimpleName();
        }
        target.delete();
        return encoded;
    }

    /** Stops without sending the clip anywhere; used when the sheet closes. */
    static synchronized void stopQuietly() {
        MediaRecorder current = recorder;
        recorder = null;
        if (current != null) {
            try {
                current.stop();
            } catch (Exception ignored) {
                // It may already be stopped or too short to flush.
            }
            try {
                current.release();
            } catch (Exception ignored) {
                // Nothing left to release.
            }
        }
        if (file != null) {
            file.delete();
            file = null;
        }
    }
}
