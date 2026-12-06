package com.exemple.demo;

import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Imitates the thread names of each application server, so the analyzer classifies the threads with the
 * matching platform profile. The application code itself lives in com.exemple.*.
 */
public enum Stack {
    SPRING("http-nio-8080-exec-%d", "reactor-http-nio-%d"),
    JBOSS("default task-%d", "default I/O-%d"),
    WEBSPHERE("WebContainer : %d", "WebContainer : %d");

    private final String workerPattern;
    private final String eventLoopPattern;

    Stack(String workerPattern, String eventLoopPattern) {
        this.workerPattern = workerPattern;
        this.eventLoopPattern = eventLoopPattern;
    }

    public static Stack of(String s) {
        return switch (s == null ? "spring" : s) {
            case "jboss" -> JBOSS;
            case "websphere" -> WEBSPHERE;
            default -> SPRING;
        };
    }

    /** Request worker pool with the server's naming; idle workers wait on the queue like real servers do. */
    public ThreadPoolExecutor workers(int size) {
        AtomicInteger n = new AtomicInteger(this == WEBSPHERE ? 0 : 1);
        ThreadFactory f = r -> {
            Thread t = new Thread(r, String.format(workerPattern, n.getAndIncrement()));
            t.setDaemon(true);
            return t;
        };
        ThreadPoolExecutor pool = new ThreadPoolExecutor(size, size, 60, TimeUnit.SECONDS, new LinkedBlockingQueue<>(), f);
        pool.prestartAllCoreThreads();
        return pool;
    }

    public Thread eventLoop(int index, Runnable body) {
        Thread t = new Thread(body, String.format(eventLoopPattern, index));
        t.setDaemon(true);
        return t;
    }
}
