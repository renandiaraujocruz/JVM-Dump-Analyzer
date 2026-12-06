package com.exemple.legacy;

import com.exemple.order.OrderService;

/** Old code that closes files in finalize(). A slow close blocks the single Finalizer thread. */
public class LegacyFileHandle {
    private final byte[] buffer = new byte[1024];

    @Override
    @SuppressWarnings({"deprecation", "removal"})
    protected void finalize() {
        flushToNetworkShare();
    }

    private void flushToNetworkShare() {
        OrderService.pause(600_000);
    }

    public int size() { return buffer.length; }
}
