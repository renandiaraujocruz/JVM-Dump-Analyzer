package com.exemple.session;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** Keeps every user session forever: sessions are added on login and never removed on logout or timeout. */
public final class SessionRegistry {
    private static final Map<String, UserSession> SESSIONS = new ConcurrentHashMap<>();

    private SessionRegistry() { }

    public static void login(String userId) {
        SESSIONS.put(userId + "-" + System.nanoTime(), new UserSession(userId));
    }

    public static int size() { return SESSIONS.size(); }

    public static final class UserSession {
        private final String userId;
        private final List<String> recentlyViewed = new ArrayList<>();
        private final byte[] preferences = new byte[2048];

        UserSession(String userId) {
            this.userId = userId;
            for (int i = 0; i < 8; i++) recentlyViewed.add("SKU-" + userId + "-" + i);
        }

        public String userId() { return userId; }
        public int prefs() { return preferences.length; }
    }
}
