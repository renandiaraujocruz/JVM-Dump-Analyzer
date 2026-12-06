package com.exemple.jobs;

/** A @Scheduled job that reconciles the day's transactions. It runs for minutes and holds the only scheduler thread. */
public class ReconciliationJob implements Runnable {
    public static volatile long sink;

    @Override
    public void run() {
        long acc = 0;
        while (true) {
            acc += reconcileTransaction(acc);
            sink = acc;
        }
    }

    private long reconcileTransaction(long seed) {
        long h = seed;
        for (int i = 0; i < 1000; i++) h = h * 6364136223846793005L + 1442695040888963407L;
        return h & 0xff;
    }
}
