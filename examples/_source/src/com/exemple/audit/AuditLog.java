package com.exemple.audit;

import java.io.IOException;
import java.io.OutputStream;
import java.util.logging.Level;
import java.util.logging.Logger;
import java.util.logging.SimpleFormatter;
import java.util.logging.StreamHandler;

/**
 * Audit trail written synchronously through java.util.logging to a slow disk. StreamHandler.publish is
 * synchronized, so every request thread that logs waits for the one that is writing.
 */
public final class AuditLog {
    private static final Logger LOG = Logger.getLogger("com.exemple.audit");

    static {
        LOG.setUseParentHandlers(false);
        StreamHandler handler = new StreamHandler(new SlowAuditStream(), new SimpleFormatter()) {
            @Override public synchronized void publish(java.util.logging.LogRecord record) {
                super.publish(record);
                flush();
            }
        };
        LOG.addHandler(handler);
    }

    private AuditLog() { }

    public static void record(String event) {
        LOG.log(Level.INFO, "audit {0}", event);
    }

    /** A network share that answers every write slowly. */
    static final class SlowAuditStream extends OutputStream {
        @Override public void write(int b) throws IOException { slow(); }
        @Override public void write(byte[] b, int off, int len) throws IOException { slow(); }
        private static void slow() {
            try { Thread.sleep(600_000); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        }
    }
}
