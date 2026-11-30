package com.murekkep.notes;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The first voice-command trial is deliberately small: only actions that this
 * APK can really complete are understood. It uses keywords, not an AI service.
 */
final class VoiceCommand {
    enum Kind { NOTE, TIMER, NONE }

    private static final Pattern NOTE = Pattern.compile(
            "\\b(?:yeni\\s+)?not(?:u|lar|ları)?\\s+"
                    + "(?:oluştur|olustur|ekle|al|yaz|kaydet|aç|ac)\\b",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private static final Pattern TIMER = Pattern.compile(
            "\\b(?:zamanlayıcı|zamanlayici|timer|sayaç|sayac)(?:y[ıi])?\\b"
                    + "[\\s\\S]*\\b(?:başlat|baslat|çalıştır|calistir|kur)\\b|"
                    + "\\b(?:başlat|baslat|çalıştır|calistir)\\b"
                    + "[\\s\\S]*\\b(?:zamanlayıcı|zamanlayici|timer|sayaç|sayac)\\b",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    private static final Pattern MINUTES = Pattern.compile(
            "(\\d{1,3})\\s*(?:dakika|dk|min|minute)",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    final Kind kind;
    final String transcript;
    final String text;
    final int minutes;

    private VoiceCommand(Kind kind, String transcript, String text, int minutes) {
        this.kind = kind;
        this.transcript = transcript;
        this.text = text;
        this.minutes = minutes;
    }

    static VoiceCommand parse(String heard) {
        String transcript = heard == null ? "" : heard.trim();
        String lower = transcript.toLowerCase(Locale.forLanguageTag("tr-TR"));
        if (TIMER.matcher(lower).find()) {
            return new VoiceCommand(
                    Kind.TIMER, transcript, "", minutes(lower));
        }
        if (NOTE.matcher(lower).find()) {
            return new VoiceCommand(
                    Kind.NOTE, transcript, noteText(transcript), 0);
        }
        return new VoiceCommand(Kind.NONE, transcript, "", 0);
    }

    boolean isRecognized() {
        return kind != Kind.NONE;
    }

    String label() {
        if (kind == Kind.NOTE) return "Not oluştur";
        if (kind == Kind.TIMER) {
            return minutes > 0
                    ? "Zamanlayıcı başlat · " + minutes + " dakika"
                    : "Zamanlayıcı başlat · mevcut süre";
        }
        return "Anlaşılmadı";
    }

    private static String noteText(String raw) {
        Matcher matcher = NOTE.matcher(raw);
        if (!matcher.find()) return "";
        String text = raw.substring(matcher.end());
        return text.replaceFirst(
                "^[\\s:;,.\\-–—\"'“”‘’]+", "").trim();
    }

    private static int minutes(String lower) {
        Matcher matcher = MINUTES.matcher(lower);
        if (!matcher.find()) return 0;
        try {
            int value = Integer.parseInt(matcher.group(1));
            return value >= 1 && value <= 240 ? value : 0;
        } catch (NumberFormatException ignored) {
            return 0;
        }
    }
}
