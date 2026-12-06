package com.exemple.notify;

import com.exemple.order.OrderService;

/** Starts a new thread for every notification and never limits them: a thread leak. */
public final class NotificationSender {
    private static int counter;

    private NotificationSender() { }

    public static void sendAsync(String message) {
        Thread t = new Thread(() -> deliver(message), "notification-sender-" + (++counter));
        t.setDaemon(true);
        t.start();
    }

    private static void deliver(String message) {
        OrderService.pause(600_000);
    }
}
