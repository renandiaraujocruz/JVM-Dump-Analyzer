package com.exemple.payment;

import com.exemple.order.OrderService;
import java.util.concurrent.locks.ReentrantLock;

/** Ledger guarded by a ReentrantLock. One thread holds it during a slow settlement; the others park waiting. */
public class PaymentLedger {
    private final ReentrantLock ledgerLock = new ReentrantLock();

    public void settleBatch() {
        ledgerLock.lock();
        try {
            OrderService.pause(600_000);
        } finally {
            ledgerLock.unlock();
        }
    }

    public void post(String paymentId) {
        ledgerLock.lock();
        try {
            OrderService.pause(1);
        } finally {
            ledgerLock.unlock();
        }
    }
}
