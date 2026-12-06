package com.exemple.plugins;

import java.lang.reflect.Proxy;
import java.net.URL;
import java.net.URLClassLoader;
import java.util.ArrayList;
import java.util.List;

/**
 * Reloads "plugins" by creating a new class loader each time and keeping the old ones referenced. Each loader
 * defines its own proxy class, so the number of loaded classes (and metaspace) keeps growing.
 */
public final class PluginLoader {
    private static final List<Object> LOADED = new ArrayList<>();

    private PluginLoader() { }

    public interface Plugin { String name(); }

    public static void reload(int times) {
        for (int i = 0; i < times; i++) {
            ClassLoader cl = new URLClassLoader(new URL[0], PluginLoader.class.getClassLoader());
            Object proxy = Proxy.newProxyInstance(cl, new Class<?>[] {Plugin.class}, (p, m, a) -> "plugin");
            LOADED.add(proxy);
            LOADED.add(cl);
        }
    }

    public static int count() { return LOADED.size() / 2; }
}
