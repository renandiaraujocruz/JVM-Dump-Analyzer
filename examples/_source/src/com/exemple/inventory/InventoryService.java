package com.exemple.inventory;

import com.exemple.order.OrderService;
import java.util.concurrent.locks.ReentrantLock;

public class InventoryService {
    private final Object stockLock = new Object();
    private final ReentrantLock stockLockJuc = new ReentrantLock();
    private final OrderService orders;

    public InventoryService(OrderService orders) { this.orders = orders; }

    public void reserveStock(String orderId) {
        synchronized (stockLock) {
            OrderService.pause(1);
        }
    }

    /** Restock takes the stock lock first and then needs the order lock. */
    public void restock(String sku) {
        synchronized (stockLock) {
            OrderService.pause(200);
            orders.cancelOrder("pending-" + sku);
        }
    }

    public void reserveStockWithLocks(String orderId) {
        stockLockJuc.lock();
        try {
            OrderService.pause(1);
        } finally {
            stockLockJuc.unlock();
        }
    }

    public void restockWithLocks(String sku) {
        stockLockJuc.lock();
        try {
            OrderService.pause(200);
            orders.lockOrdersFor("pending-" + sku);
        } finally {
            stockLockJuc.unlock();
        }
    }
}
