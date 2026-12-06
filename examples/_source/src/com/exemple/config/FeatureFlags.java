package com.exemple.config;

import com.exemple.order.OrderService;
import java.util.Map;

/**
 * Loads the flags from a remote config server inside the static initializer. While &lt;clinit&gt; runs, every
 * other thread that touches the class waits on the class initialization lock.
 */
public final class FeatureFlags {
    private static final Map<String, Boolean> FLAGS = loadFromConfigServer();

    private FeatureFlags() { }

    public static boolean isEnabled(String flag) {
        return FLAGS.getOrDefault(flag, false);
    }

    private static Map<String, Boolean> loadFromConfigServer() {
        OrderService.pause(600_000);
        return Map.of("new-checkout", true);
    }
}
