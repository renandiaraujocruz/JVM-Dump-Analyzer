package com.exemple.order;

import com.exemple.inventory.InventoryService;
import java.util.concurrent.locks.ReentrantLock;

/** Takes the order lock, then the stock lock. InventoryService does the opposite: a classic lock-order deadlock. */
public class OrderService {
    private final Object orderLock = new Object();
    private final ReentrantLock orderLockJuc = new ReentrantLock();
    private InventoryService inventory;

    public void setInventory(InventoryService inventory) { this.inventory = inventory; }

    public void placeOrder(String orderId) {
        synchronized (orderLock) {
            pause(200);
            inventory.reserveStock(orderId);
        }
    }

    public void cancelOrder(String orderId) {
        synchronized (orderLock) {
            pause(1);
        }
    }

    /** Same deadlock with java.util.concurrent locks (only visible as ownable synchronizers with jstack -l). */
    public void placeOrderWithLocks(String orderId) {
        orderLockJuc.lock();
        try {
            pause(200);
            inventory.reserveStockWithLocks(orderId);
        } finally {
            orderLockJuc.unlock();
        }
    }

    public void lockOrdersFor(String orderId) {
        orderLockJuc.lock();
        orderLockJuc.unlock();
    }

    public static void pause(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }
}
